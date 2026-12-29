import { copyFileSync, existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { Log } from './log.ts';
import type { PlayerUpdate, Track } from './types.ts';

/** Schema version stored in SQLite's user_version and in data-version.json. */
export const STATS_SCHEMA_VERSION = 1;

/** A quick skip does not count as a song played. */
export const MIN_TRACKED_PLAY_MS = 5_000;

/** How often an in-progress song is written to disk (the 5 s mark is always saved). */
export const STATS_CHECKPOINT_MS = 10_000;

/**
 * A delayed sample (a stalled helper, a suspended laptop) must not add minutes
 * of listening time for a gap during which Lilt was not observing playback.
 */
export const STATS_MAX_OBSERVATION_GAP_MS = 3_000;

export const STATS_TOP_LIMIT = 5;
export const STATS_HISTORY_LIMIT = 8;

export interface ArtistStat {
  name: string;
  plays: number;
  listenedMs: number;
}

export interface TrackStat {
  title: string;
  artist: string;
  plays: number;
  listenedMs: number;
}

export interface DailyStat {
  /** Local calendar day, YYYY-MM-DD. */
  date: string;
  listenedMs: number;
  plays: number;
}

export interface ListeningHistoryEntry {
  id: number;
  title: string;
  artist: string;
  album: string;
  artworkUrl: string;
  startedAt: number;
  listenedMs: number;
  durationMs: number;
  completed: boolean;
}

export interface ListeningStats {
  enabled: boolean;
  available: boolean;
  error: string | null;
  schemaVersion: number | null;
  revision: number;
  databaseBytes: number;
  totalListenedMs: number;
  totalPlays: number;
  uniqueArtists: number;
  uniqueTracks: number;
  firstPlayedAt: number | null;
  lastPlayedAt: number | null;
  topArtists: ArtistStat[];
  topTracks: TrackStat[];
  last7Days: DailyStat[];
  history: ListeningHistoryEntry[];
  historyLimit: number;
}

/** An empty snapshot for the moment before statistics have been opened. */
export function emptyListeningStats(): ListeningStats {
  return {
    enabled: false,
    available: false,
    error: null,
    schemaVersion: null,
    revision: 0,
    databaseBytes: 0,
    totalListenedMs: 0,
    totalPlays: 0,
    uniqueArtists: 0,
    uniqueTracks: 0,
    firstPlayedAt: null,
    lastPlayedAt: null,
    topArtists: [],
    topTracks: [],
    last7Days: [],
    history: [],
    historyLimit: STATS_HISTORY_LIMIT,
  };
}

export interface StatisticsServiceOptions {
  dbPath: string;
  /** Folder outside the data folder that keeps safety copies of the database. */
  backupDir?: string;
  log?: Log;
  now?: () => number;
  minPlayMs?: number;
  checkpointMs?: number;
  maxObservationGapMs?: number;
  topLimit?: number;
  historyLimit?: number;
  /** How often an in-progress session is snapshotted into the backup folder. */
  backupIntervalMs?: number;
}

/** How often the safety copy is refreshed while a song is still playing. */
export const STATS_BACKUP_INTERVAL_MS = 30_000;

interface ActiveSession {
  id: number;
  trackId: string;
  title: string;
  artist: string;
  album: string;
  artworkUrl: string;
  durationMs: number;
  startedAt: number;
  listenedMs: number;
  lastObservedAt: number;
  lastIsPlaying: boolean;
  lastPositionMs: number;
  nextCheckpointMs: number;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Local calendar date key (not UTC), so "today" matches the listener's clock. */
export function localDateKey(epochMs: number): string {
  const date = new Date(epochMs);
  const year = String(date.getFullYear()).padStart(4, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function dayKeyOffset(epochMs: number, dayOffset: number): string {
  const date = new Date(epochMs);
  date.setHours(12, 0, 0, 0);
  date.setDate(date.getDate() + dayOffset);
  return localDateKey(date.getTime());
}

function startOfLocalDayOffset(epochMs: number, dayOffset: number): number {
  const date = new Date(epochMs);
  date.setHours(0, 0, 0, 0);
  date.setDate(date.getDate() + dayOffset);
  return date.getTime();
}

function numberValue(value: unknown): number {
  const result = Number(value ?? 0);
  return Number.isFinite(result) ? result : 0;
}

function nullableNumber(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const result = Number(value);
  return Number.isFinite(result) ? result : null;
}

function stringValue(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

const SCHEMA_V1 = `
  CREATE TABLE IF NOT EXISTS plays (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    track_key TEXT NOT NULL,
    artist_key TEXT NOT NULL,
    title TEXT NOT NULL,
    artist TEXT NOT NULL,
    album TEXT NOT NULL DEFAULT '',
    artwork_url TEXT NOT NULL DEFAULT '',
    duration_ms INTEGER NOT NULL DEFAULT 0,
    started_at INTEGER NOT NULL,
    ended_at INTEGER,
    listened_ms INTEGER NOT NULL DEFAULT 0,
    completed INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS idx_plays_started_at ON plays(started_at);
  CREATE INDEX IF NOT EXISTS idx_plays_track_key ON plays(track_key);
  CREATE INDEX IF NOT EXISTS idx_plays_artist_key ON plays(artist_key);
  PRAGMA user_version = ${STATS_SCHEMA_VERSION};
`;

class NewerSchemaError extends Error {}

/**
 * Local listening statistics, stored in a small SQLite database with Node's
 * built-in driver (no runtime dependencies). Only a finished song reaching
 * `minPlayMs` counts as a play. A play in progress is inserted on its first
 * sample, checkpointed at the 5 s mark and every 10 s after that, and finished
 * on pause-to-stop, a track change or shutdown, so a crash loses at most a few
 * seconds of the current song. Rows left open by a crash are closed on the next
 * launch.
 */
export class StatisticsService {
  readonly dbPath: string;
  readonly backupPath: string | null;
  private readonly previousBackupPath: string | null;
  private readonly backupIntervalMs: number;
  private readonly log: Log | null;
  private readonly now: () => number;
  private readonly minPlayMs: number;
  private readonly checkpointMs: number;
  private readonly maxObservationGapMs: number;
  private readonly topLimit: number;
  private readonly historyLimit: number;
  private lastBackupAt = 0;

  private db: DatabaseSync | null = null;
  private enabled = false;
  private active: ActiveSession | null = null;
  private revision = 0;
  private initError: string | null = null;
  private currentSchemaVersion: number | null = null;
  private schemaTooNew = false;
  private writeFailureLogged = false;

  private cached: ListeningStats | null = null;
  private cachedDay = '';

  constructor(options: StatisticsServiceOptions) {
    this.dbPath = options.dbPath;
    this.backupPath = options.backupDir ? join(options.backupDir, 'statistics.db') : null;
    this.previousBackupPath = options.backupDir ? join(options.backupDir, 'statistics.prev.db') : null;
    this.backupIntervalMs = options.backupIntervalMs ?? STATS_BACKUP_INTERVAL_MS;
    this.log = options.log ?? null;
    this.now = options.now ?? (() => Date.now());
    this.minPlayMs = options.minPlayMs ?? MIN_TRACKED_PLAY_MS;
    this.checkpointMs = options.checkpointMs ?? STATS_CHECKPOINT_MS;
    this.maxObservationGapMs = options.maxObservationGapMs ?? STATS_MAX_OBSERVATION_GAP_MS;
    this.topLimit = options.topLimit ?? STATS_TOP_LIMIT;
    this.historyLimit = options.historyLimit ?? STATS_HISTORY_LIMIT;
    this.open();
  }

  get available(): boolean {
    return this.db !== null;
  }

  get error(): string | null {
    return this.initError;
  }

  get schemaVersion(): number | null {
    return this.currentSchemaVersion;
  }

  get databaseBytes(): number {
    try {
      return statSync(this.dbPath).size;
    } catch {
      return 0;
    }
  }

  setEnabled(enabled: boolean, now: number = this.now()): void {
    if (this.enabled === enabled) return;
    if (!enabled) this.endActive(now);
    this.enabled = enabled;
    // Turning recording on starts a fresh play on the next sample; turning it
    // off leaves saved plays untouched.
    if (enabled) this.active = null;
    this.revision++;
  }

  /**
   * Feed every playback sample. Called for ads/silence too so an interrupted
   * play is finished immediately.
   */
  observe(update: PlayerUpdate, now: number = this.now()): void {
    if (!this.enabled || !this.db) return;

    if (update.kind !== 'track') {
      this.endActive(now);
      return;
    }

    const snapshot = update.snapshot;
    const track = snapshot.track;
    const active = this.active;

    if (!active) {
      this.startActive(track, snapshot.isPlaying, snapshot.progressMs, now);
      return;
    }

    if (active.trackId !== track.id || this.isRestart(active, snapshot.isPlaying, snapshot.progressMs)) {
      this.endActive(now);
      this.startActive(track, snapshot.isPlaying, snapshot.progressMs, now);
      return;
    }

    this.accumulate(active, now);
    active.lastObservedAt = now;
    active.lastIsPlaying = snapshot.isPlaying;
    active.lastPositionMs = snapshot.progressMs;

    if (active.listenedMs >= active.nextCheckpointMs) {
      while (active.nextCheckpointMs <= active.listenedMs) active.nextCheckpointMs += this.checkpointMs;
      if (this.persistActive(active)) this.revision++;
    }
    this.backupNow(false);
  }

  /** Finish the current play (if any) and close the database. */
  stop(now: number = this.now()): void {
    this.endActive(now);
    const db = this.db;
    this.db = null;
    if (db) {
      try {
        db.close();
      } catch {
        // Closing is best-effort; SQLite has already committed every write.
      }
    }
  }

  /**
   * Delete every saved play and start over. If the database file is corrupt
   * (or could not be opened) it is replaced with a fresh one. A file written
   * by a newer schema is left untouched so newer statistics are never lost.
   */
  clear(): void {
    this.active = null;
    if (this.schemaTooNew) {
      throw new Error(
        'The statistics file was created by a newer version of Lilt, so Lilt will not change it. Update Lilt or remove statistics.db yourself.',
      );
    }
    try {
      if (!this.db) this.open();
      if (!this.db) {
        // The existing file (if any) cannot be opened; replace it.
        this.removeDatabaseFiles();
        this.open();
      }
      if (!this.db) throw new Error(this.initError ?? 'Could not open the statistics database.');
      try {
        this.db.exec('DELETE FROM plays; VACUUM;');
      } catch (error) {
        // A readable header with a damaged body: rebuild from scratch.
        const db = this.db;
        this.db = null;
        try {
          db?.close();
        } catch {
          // Ignore.
        }
        this.removeDatabaseFiles();
        this.open();
        if (!this.db) throw error;
      }
      this.revision++;
      this.backupNow(true);
      // A deliberate clear should not leave the old plays in the previous
      // safety generation either. The current backup is now the empty database.
      if (this.previousBackupPath) {
        try {
          rmSync(this.previousBackupPath, { force: true });
        } catch {
          // Best effort; leaving a previous generation never restores it automatically.
        }
      }
      this.log?.info('Listening statistics cleared.');
    } catch (error) {
      this.log?.error('Could not reset listening statistics', error);
      throw new Error('Could not reset listening statistics. Check that the Lilt data folder is writable and try again.');
    }
  }

  /** A cached snapshot of the listening statistics. Cheap to call on every poll. */
  snapshot(): ListeningStats {
    const day = localDateKey(this.now());
    if (
      this.cached &&
      this.cached.revision === this.revision &&
      this.cached.enabled === this.enabled &&
      this.cached.available === this.available &&
      this.cached.error === this.initError &&
      this.cachedDay === day
    ) {
      return this.cached;
    }

    const result = this.computeSnapshot();
    this.cached = result;
    this.cachedDay = day;
    return result;
  }

  // ---------------------------------------------------------------------------
  // Database setup
  // ---------------------------------------------------------------------------

  private open(): void {
    mkdirSync(dirname(this.dbPath), { recursive: true });
    let restored = false;
    try {
      const missing = !existsSync(this.dbPath) || statSync(this.dbPath).size === 0;
      if (missing) restored = this.restoreFromBackup('statistics.db was missing');
    } catch {
      // If the size cannot be read, the normal open below reports the problem.
    }

    try {
      this.openAndPrepare();
      if (restored) this.log?.info('Listening statistics were restored from the safety backup.');
      this.backupNow(true);
      return;
    } catch (error) {
      if (!(error instanceof NewerSchemaError) && !restored && this.restoreFromBackup(errorText(error))) {
        try {
          this.openAndPrepare();
          this.log?.info('Listening statistics were restored from the safety backup after the database could not be opened.');
          this.backupNow(true);
          return;
        } catch (retryError) {
          error = retryError;
        }
      }
      this.db = null;
      this.schemaTooNew = error instanceof NewerSchemaError;
      this.initError = errorText(error);
      this.currentSchemaVersion = null;
      this.log?.warn(`Listening statistics are unavailable: ${this.initError}`);
    }
  }

  private openAndPrepare(): void {
    const db = new DatabaseSync(this.dbPath);
    try {
      db.exec('PRAGMA busy_timeout = 2000;');
      this.migrate(db);
      this.ensureArtworkColumn(db);
      this.recoverUnfinishedPlays(db);
    } catch (error) {
      try {
        db.close();
      } catch {
        // Ignore a second failure while cleaning up.
      }
      throw error;
    }
    this.db = db;
    this.initError = null;
    this.schemaTooNew = false;
    this.writeFailureLogged = false;
  }

  /**
   * Bring back the safety copy when statistics.db has gone missing or cannot
   * be read. The damaged file is kept aside, never deleted.
   */
  private restoreFromBackup(reason: string): boolean {
    const backup = this.backupPath;
    if (!backup || !existsSync(backup)) return false;
    try {
      if (statSync(backup).size === 0) return false;
      if (existsSync(this.dbPath)) {
        const aside = `${this.dbPath}.damaged-${this.now()}`;
        try {
          renameSync(this.dbPath, aside);
        } catch {
          rmSync(this.dbPath, { force: true });
        }
      }
      for (const suffix of ['-journal', '-wal', '-shm']) {
        try {
          rmSync(`${this.dbPath}${suffix}`, { force: true });
        } catch {
          // Leftovers are harmless once the main file is replaced.
        }
      }
      copyFileSync(backup, this.dbPath);
      this.log?.info(`Restoring statistics from the safety backup (${reason}).`);
      return true;
    } catch (error) {
      this.log?.warn(`Could not restore statistics from the safety backup: ${errorText(error)}`);
      return false;
    }
  }

  /**
   * Save a consistent snapshot of the database into the backup folder.
   * VACUUM INTO gives a compact, transactionally consistent copy without
   * closing the live database. Keeps one previous generation as well.
   */
  backupNow(force = false): void {
    const db = this.db;
    const backup = this.backupPath;
    if (!db || !backup || this.schemaTooNew) return;
    const now = this.now();
    if (!force && now - this.lastBackupAt < this.backupIntervalMs) return;
    this.lastBackupAt = now;
    const temporary = `${backup}.tmp`;
    try {
      mkdirSync(dirname(backup), { recursive: true });
      try {
        rmSync(temporary, { force: true });
      } catch {
        // VACUUM INTO below reports a useful error if it cannot replace it.
      }
      try {
        db.exec(`VACUUM INTO '${temporary.replace(/'/g, "''")}'`);
      } catch {
        // COPY fallback is still a consistent snapshot between statements.
        rmSync(temporary, { force: true });
        copyFileSync(this.dbPath, temporary);
      }
      if (this.previousBackupPath) {
        try {
          if (existsSync(backup)) {
            rmSync(this.previousBackupPath, { force: true });
            copyFileSync(backup, this.previousBackupPath);
          }
        } catch {
          // Keeping the previous generation is best effort.
        }
      }
      try {
        renameSync(temporary, backup);
      } catch {
        // Windows can refuse a replace if a scanner holds the file; retry once.
        rmSync(backup, { force: true });
        renameSync(temporary, backup);
      }
    } catch (error) {
      this.log?.warn(`Could not update the statistics safety backup: ${errorText(error)}`);
      try {
        rmSync(temporary, { force: true });
      } catch {
        // Best effort.
      }
    }
  }

  private migrate(db: DatabaseSync): void {
    const row = db.prepare('PRAGMA user_version').get();
    const version = numberValue(row?.user_version);
    if (version > STATS_SCHEMA_VERSION) {
      throw new NewerSchemaError(
        `statistics.db uses schema ${version}, but this version of Lilt only understands schema ${STATS_SCHEMA_VERSION}. Update Lilt to read it again.`,
      );
    }
    if (version < 1) db.exec(SCHEMA_V1);
    // Future versions add their own `if (version < N)` migration steps here,
    // keeping earlier rows intact.
    this.currentSchemaVersion = Math.max(version, STATS_SCHEMA_VERSION);
  }

  /**
   * Older databases have no artwork column yet. Adding it is backward
   * compatible with existing rows (they simply show the music-note fallback),
   * so the schema version stays at 1.
   */
  private ensureArtworkColumn(db: DatabaseSync): void {
    const columns = db.prepare('PRAGMA table_info(plays)').all();
    let found = false;
    for (const column of columns) {
      if (stringValue(column.name) === 'artwork_url') {
        found = true;
        break;
      }
    }
    if (!found) db.exec("ALTER TABLE plays ADD COLUMN artwork_url TEXT NOT NULL DEFAULT ''");
  }

  /** Store cover art for the current play and any earlier plays of the same track. */
  setArtwork(trackId: string, artworkUrl: string): void {
    const db = this.db;
    if (!db || this.schemaTooNew || !trackId || !artworkUrl) return;
    try {
      const result = db
        .prepare("UPDATE plays SET artwork_url = ? WHERE track_key = ? AND artwork_url <> ?")
        .run(artworkUrl, trackId, artworkUrl);
      if (this.active && this.active.trackId === trackId) this.active.artworkUrl = artworkUrl;
      if (Number(result.changes) > 0) this.revision++;
      this.backupNow(false);
    } catch (error) {
      this.recordWriteFailure('Could not save cover art for a listening history entry', error);
    }
  }

  private recoverUnfinishedPlays(db: DatabaseSync): void {
    // Lilt closed or crashed mid-song. Keep the time already checkpointed and
    // treat the play as finished rather than dropping it (or leaving it open).
    const closed = db
      .prepare('UPDATE plays SET ended_at = started_at + listened_ms WHERE ended_at IS NULL')
      .run();
    db.prepare('DELETE FROM plays WHERE listened_ms < ?').run(this.minPlayMs);
    if (Number(closed.changes) > 0) {
      this.log?.info(`Closed ${closed.changes} unfinished listening ${Number(closed.changes) === 1 ? 'entry' : 'entries'} from the previous run.`);
    }
  }

  private removeDatabaseFiles(): void {
    for (const suffix of ['', '-journal', '-wal', '-shm']) {
      try {
        rmSync(`${this.dbPath}${suffix}`, { force: true });
      } catch {
        // If a file cannot be removed, open() reports the failure instead.
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Recording a play
  // ---------------------------------------------------------------------------

  private isRestart(active: ActiveSession, isPlaying: boolean, positionMs: number): boolean {
    if (!isPlaying || active.durationMs <= 0) return false;
    return active.lastPositionMs >= active.durationMs * 0.8 && positionMs + 5_000 < active.lastPositionMs;
  }

  private startActive(track: Track, isPlaying: boolean, positionMs: number, now: number): void {
    const db = this.db;
    if (!db) return;
    try {
      const result = db
        .prepare(
          `INSERT INTO plays (track_key, artist_key, title, artist, album, artwork_url, duration_ms, started_at, listened_ms, completed)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 0)`,
        )
        .run(
          track.id,
          track.artist.trim().toLowerCase(),
          track.title,
          track.artist,
          track.album,
          track.artworkUrl || '',
          Math.max(0, Math.round(track.durationMs)),
          Math.round(now),
        );
      this.active = {
        id: Number(result.lastInsertRowid),
        trackId: track.id,
        title: track.title,
        artist: track.artist,
        album: track.album,
        artworkUrl: track.artworkUrl || '',
        durationMs: Math.max(0, Math.round(track.durationMs)),
        startedAt: now,
        listenedMs: 0,
        lastObservedAt: now,
        lastIsPlaying: isPlaying,
        lastPositionMs: positionMs,
        nextCheckpointMs: this.minPlayMs,
      };
      this.writeFailureLogged = false;
    } catch (error) {
      this.recordWriteFailure('Could not start a listening statistics entry', error);
      this.active = null;
    }
  }

  private accumulate(active: ActiveSession, now: number): void {
    if (!active.lastIsPlaying) return;
    const delta = Math.min(Math.max(0, now - active.lastObservedAt), this.maxObservationGapMs);
    active.listenedMs += delta;
  }

  private isCompleted(listenedMs: number, durationMs: number): boolean {
    return durationMs > 0 && listenedMs >= durationMs * 0.9;
  }

  private persistActive(active: ActiveSession): boolean {
    const db = this.db;
    if (!db) return false;
    try {
      db.prepare('UPDATE plays SET listened_ms = ?, completed = ? WHERE id = ?').run(
        Math.round(active.listenedMs),
        this.isCompleted(active.listenedMs, active.durationMs) ? 1 : 0,
        active.id,
      );
      this.writeFailureLogged = false;
      return true;
    } catch (error) {
      this.recordWriteFailure('Could not update listening statistics', error);
      return false;
    }
  }

  private endActive(now: number): void {
    const active = this.active;
    if (!active) return;
    this.active = null;
    // Make sure the final partial interval counts before writing the last time.
    this.accumulate(active, now);

    const db = this.db;
    if (!db) return;
    try {
      if (active.listenedMs < this.minPlayMs) {
        // Too short to count as a play; remove the unfinished row.
        db.prepare('DELETE FROM plays WHERE id = ?').run(active.id);
        this.revision++;
        return;
      }
      db.prepare('UPDATE plays SET listened_ms = ?, completed = ?, ended_at = ? WHERE id = ?').run(
        Math.round(active.listenedMs),
        this.isCompleted(active.listenedMs, active.durationMs) ? 1 : 0,
        Math.round(now),
        active.id,
      );
      this.writeFailureLogged = false;
    } catch (error) {
      this.recordWriteFailure('Could not finish a listening statistics entry', error);
    }
    this.revision++;
    this.backupNow(true);
  }

  private recordWriteFailure(message: string, error: unknown): void {
    if (this.writeFailureLogged) return;
    this.writeFailureLogged = true;
    this.log?.warn(`${message}: ${errorText(error)}`);
  }

  // ---------------------------------------------------------------------------
  // Queries
  // ---------------------------------------------------------------------------

  private computeSnapshot(): ListeningStats {
    const now = this.now();
    const base: ListeningStats = {
      enabled: this.enabled,
      available: this.available,
      error: this.initError,
      schemaVersion: this.currentSchemaVersion,
      revision: this.revision,
      databaseBytes: this.databaseBytes,
      totalListenedMs: 0,
      totalPlays: 0,
      uniqueArtists: 0,
      uniqueTracks: 0,
      firstPlayedAt: null,
      lastPlayedAt: null,
      topArtists: [],
      topTracks: [],
      last7Days: this.emptyWeek(now),
      history: [],
      historyLimit: this.historyLimit,
    };
    const db = this.db;
    if (!db) return base;

    try {
      const totals = db
        .prepare(
          `SELECT COUNT(*) AS plays,
                  COALESCE(SUM(listened_ms), 0) AS listened_ms,
                  COUNT(DISTINCT artist_key) AS artists,
                  COUNT(DISTINCT track_key) AS tracks,
                  MIN(started_at) AS first_played,
                  MAX(started_at) AS last_played
           FROM plays WHERE listened_ms >= ?`,
        )
        .get(this.minPlayMs);

      const artistRows = db
        .prepare(
          `SELECT artist AS name, COUNT(*) AS plays, COALESCE(SUM(listened_ms), 0) AS listened_ms,
                  MAX(started_at) AS last_played
           FROM plays WHERE listened_ms >= ?
           GROUP BY artist_key
           ORDER BY plays DESC, listened_ms DESC, last_played DESC
           LIMIT ?`,
        )
        .all(this.minPlayMs, this.topLimit);

      const trackRows = db
        .prepare(
          `SELECT title, artist, COUNT(*) AS plays, COALESCE(SUM(listened_ms), 0) AS listened_ms,
                  MAX(started_at) AS last_played
           FROM plays WHERE listened_ms >= ?
           GROUP BY track_key
           ORDER BY plays DESC, listened_ms DESC, last_played DESC
           LIMIT ?`,
        )
        .all(this.minPlayMs, this.topLimit);

      const historyRows = db
        .prepare(
          `SELECT id, title, artist, album, artwork_url, started_at, listened_ms, duration_ms, completed
           FROM plays WHERE listened_ms >= ?
           ORDER BY started_at DESC, id DESC
           LIMIT ?`,
        )
        .all(this.minPlayMs, this.historyLimit);

      const weekCutoff = startOfLocalDayOffset(now, -6);
      const recentRows = db
        .prepare('SELECT started_at, listened_ms FROM plays WHERE listened_ms >= ? AND started_at >= ?')
        .all(this.minPlayMs, weekCutoff);

      const week = this.emptyWeek(now);
      const byDay = new Map(week.map((entry) => [entry.date, entry]));
      for (const row of recentRows) {
        const startedAt = numberValue(row.started_at);
        const entry = byDay.get(localDateKey(startedAt));
        if (!entry) continue;
        entry.listenedMs += numberValue(row.listened_ms);
        entry.plays += 1;
      }

      return {
        ...base,
        totalListenedMs: numberValue(totals?.listened_ms),
        totalPlays: numberValue(totals?.plays),
        uniqueArtists: numberValue(totals?.artists),
        uniqueTracks: numberValue(totals?.tracks),
        firstPlayedAt: nullableNumber(totals?.first_played),
        lastPlayedAt: nullableNumber(totals?.last_played),
        topArtists: artistRows.map((row) => ({
          name: stringValue(row.name),
          plays: numberValue(row.plays),
          listenedMs: numberValue(row.listened_ms),
        })),
        topTracks: trackRows.map((row) => ({
          title: stringValue(row.title),
          artist: stringValue(row.artist),
          plays: numberValue(row.plays),
          listenedMs: numberValue(row.listened_ms),
        })),
        last7Days: week,
        history: historyRows.map((row) => ({
          id: numberValue(row.id),
          title: stringValue(row.title),
          artist: stringValue(row.artist),
          album: stringValue(row.album),
          artworkUrl: stringValue(row.artwork_url),
          startedAt: numberValue(row.started_at),
          listenedMs: numberValue(row.listened_ms),
          durationMs: numberValue(row.duration_ms),
          completed: numberValue(row.completed) === 1,
        })),
      };
    } catch (error) {
      // A read failure should not take the dashboard down; report it in place.
      this.log?.warn(`Could not read listening statistics: ${errorText(error)}`);
      return { ...base, available: false, error: errorText(error) };
    }
  }

  private emptyWeek(now: number): DailyStat[] {
    const days: DailyStat[] = [];
    for (let offset = -6; offset <= 0; offset++) {
      days.push({ date: dayKeyOffset(now, offset), listenedMs: 0, plays: 0 });
    }
    return days;
  }
}
