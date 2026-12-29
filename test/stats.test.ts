import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test, { type TestContext } from 'node:test';
import {
  localDateKey,
  MIN_TRACKED_PLAY_MS,
  STATS_CHECKPOINT_MS,
  STATS_MAX_OBSERVATION_GAP_MS,
  STATS_SCHEMA_VERSION,
  StatisticsService,
  type StatisticsServiceOptions,
} from '../src/stats.ts';
import type { PlayerUpdate, Track } from '../src/types.ts';

function makeTrack(overrides: Partial<Track> = {}): Track {
  const title = overrides.title ?? 'Song A';
  const artist = overrides.artist ?? 'Artist A';
  return {
    id: `smtc:${artist}|${title}`,
    kind: 'track',
    title,
    artist,
    album: 'Album',
    artworkUrl: '',
    url: '',
    durationMs: 200_000,
    isLocal: false,
    ...overrides,
  };
}

function playing(track: Track, progressMs = 0): PlayerUpdate {
  return { kind: 'track', snapshot: { track, isPlaying: true, progressMs, measuredAt: 0 } };
}

function paused(track: Track, progressMs = 0): PlayerUpdate {
  return { kind: 'track', snapshot: { track, isPlaying: false, progressMs, measuredAt: 0 } };
}

const AD: PlayerUpdate = { kind: 'ad' };
const STOPPED: PlayerUpdate = { kind: 'nothing' };

/** A local wall clock we can move by hand. */
function makeClock(start: Date): { now: () => number; advance: (ms: number) => void; set: (ms: number) => void } {
  let value = start.getTime();
  return {
    now: () => value,
    advance: (ms: number) => {
      value += ms;
    },
    set: (ms: number) => {
      value = ms;
    },
  };
}

/**
 * One temp folder with a single after-hook: every service is closed first and
 * only then is the folder removed (SQLite files cannot be deleted while open
 * on Windows). Services may be stopped by the test as well; stop() is safe to
 * call twice.
 */
function makeEnv(
  t: TestContext,
  tag: string,
  now: () => number,
): { dir: string; service: (dbPath: string, overrides?: Partial<StatisticsServiceOptions>) => StatisticsService } {
  const dir = mkdtempSync(join(tmpdir(), `lilt-${tag}-`));
  const services: StatisticsService[] = [];
  t.after(() => {
    for (const service of services.reverse()) service.stop(now());
    rmSync(dir, { recursive: true, force: true });
  });
  return {
    dir,
    service(dbPath, overrides = {}) {
      const service = new StatisticsService({ dbPath, now, ...overrides });
      services.push(service);
      return service;
    },
  };
}

test('StatisticsService counts plays and listening time, ranks artists and songs, and survives a restart', (t: TestContext) => {
  const clock = makeClock(new Date(2026, 11, 20, 10, 0, 0, 0));
  const env = makeEnv(t, 'stats-core', clock.now);
  const dbPath = join(env.dir, 'statistics.db');
  // Samples in this test are minutes apart; the stalled-sample cap has its own test.
  const stats = env.service(dbPath, { maxObservationGapMs: 60_000 });

  // Nothing is recorded until recording is switched on.
  stats.observe(playing(makeTrack()), clock.now());
  clock.advance(20_000);
  stats.observe(playing(makeTrack()), clock.now());
  assert.equal(stats.snapshot().totalPlays, 0);
  assert.equal(stats.snapshot().totalListenedMs, 0);

  stats.setEnabled(true, clock.now());
  const startedAt = clock.now();

  // Song A: ten seconds, then five more before an ad stops it.
  stats.observe(playing(makeTrack({ title: 'Song A', artist: 'Artist One' })), clock.now());
  clock.advance(10_000);
  stats.observe(playing(makeTrack({ title: 'Song A', artist: 'Artist One' }), 10_000), clock.now());

  // A checkpoint was written mid-song, so the play is already visible.
  const midway = stats.snapshot();
  assert.equal(midway.totalPlays, 1);
  assert.equal(midway.totalListenedMs, 10_000);
  assert.equal(midway.topArtists[0]?.name, 'Artist One');
  assert.equal(midway.history[0]?.title, 'Song A');
  assert.equal(midway.history[0]?.album, 'Album');

  clock.advance(5_000);
  stats.observe(AD, clock.now());
  let snapshot = stats.snapshot();
  assert.equal(snapshot.totalPlays, 1);
  assert.equal(snapshot.totalListenedMs, 15_000);
  assert.equal(snapshot.uniqueArtists, 1);
  assert.equal(snapshot.uniqueTracks, 1);
  assert.equal(snapshot.firstPlayedAt, startedAt);
  assert.equal(snapshot.history[0]?.completed, false);
  assert.equal(snapshot.history[0]?.startedAt, startedAt);
  assert.equal(snapshot.history[0]?.durationMs, 200_000);

  // Song B from Artist Two: eight seconds, then a stop ends it.
  clock.advance(60_000);
  stats.observe(playing(makeTrack({ title: 'Song B', artist: 'Artist Two' })), clock.now());
  clock.advance(8_000);
  stats.observe(playing(makeTrack({ title: 'Song B', artist: 'Artist Two' }), 8_000), clock.now());
  stats.observe(STOPPED, clock.now());

  // A ten-second song played to the end counts as finished.
  const shortSong = makeTrack({ title: 'Short Song', artist: 'Artist One', durationMs: 10_000 });
  clock.advance(30_000);
  stats.observe(playing(shortSong), clock.now());
  clock.advance(4_000);
  stats.observe(playing(shortSong, 4_000), clock.now());
  clock.advance(4_000);
  stats.observe(playing(shortSong, 8_000), clock.now());
  clock.advance(2_000);
  stats.observe(playing(shortSong, 10_000), clock.now());
  stats.observe(STOPPED, clock.now());

  // A quick skip (under five seconds) never counts as a play.
  clock.advance(20_000);
  stats.observe(playing(makeTrack({ title: 'Skipped', artist: 'Artist Three' })), clock.now());
  clock.advance(1_500);
  stats.observe(playing(makeTrack({ title: 'Skipped', artist: 'Artist Three' }), 1_500), clock.now());
  clock.advance(1_000);
  stats.observe(STOPPED, clock.now());

  snapshot = stats.snapshot();
  assert.equal(snapshot.totalPlays, 3);
  assert.equal(snapshot.totalListenedMs, 15_000 + 8_000 + 10_000);
  assert.equal(snapshot.uniqueArtists, 2);
  assert.equal(snapshot.uniqueTracks, 3);
  assert.deepEqual(
    snapshot.topArtists.map((artist) => [artist.name, artist.plays, artist.listenedMs]),
    [
      ['Artist One', 2, 25_000],
      ['Artist Two', 1, 8_000],
    ],
  );
  assert.deepEqual(
    snapshot.topTracks.map((song) => [song.title, song.artist, song.plays, song.listenedMs]),
    [
      ['Song A', 'Artist One', 1, 15_000],
      ['Short Song', 'Artist One', 1, 10_000],
      ['Song B', 'Artist Two', 1, 8_000],
    ],
  );
  // Newest play first; the skipped song is absent.
  assert.deepEqual(
    snapshot.history.map((entry) => entry.title),
    ['Short Song', 'Song B', 'Song A'],
  );
  assert.equal(snapshot.history[0]?.completed, true);
  assert.equal(snapshot.history[1]?.completed, false, '8 s of a 200 s song is not finished');
  assert.equal(snapshot.history.some((entry) => entry.title === 'Skipped'), false);

  // The days are local calendar days, today last.
  const todayKey = localDateKey(clock.now());
  assert.equal(snapshot.last7Days.length, 7);
  assert.equal(snapshot.last7Days[6]?.date, todayKey);
  assert.equal(snapshot.last7Days[6]?.plays, 3);
  assert.equal(snapshot.last7Days[6]?.listenedMs, 33_000);
  assert.equal(snapshot.firstPlayedAt, startedAt);

  // Closing writes the final state; a new service (a new Lilt.exe) reads it back.
  stats.stop(clock.now());
  const second = env.service(dbPath);
  second.setEnabled(true, clock.now());
  const reopened = second.snapshot();
  assert.equal(reopened.totalPlays, 3);
  assert.equal(reopened.totalListenedMs, 33_000);
  assert.deepEqual(reopened.topArtists, snapshot.topArtists);
  assert.deepEqual(reopened.history, snapshot.history);
  assert.equal(reopened.available, true);
  assert.equal(reopened.schemaVersion, STATS_SCHEMA_VERSION);
});

test('StatisticsService checkpoints long songs, caps stalled gaps and recovers plays left open by a crash', (t: TestContext) => {
  const clock = makeClock(new Date(2026, 11, 21, 9, 0, 0, 0));
  const env = makeEnv(t, 'stats-crash', clock.now);
  const dbPath = join(env.dir, 'statistics.db');
  const song = makeTrack({ title: 'Long Song', artist: 'Long Artist' });

  const first = env.service(dbPath);
  first.setEnabled(true, clock.now());
  first.observe(playing(song), clock.now());

  // Normal two-second samples add up. At the first threshold the play is saved.
  for (let elapsed = 2_000; elapsed <= 6_000; elapsed += 2_000) {
    clock.advance(2_000);
    first.observe(playing(song, elapsed), clock.now());
  }
  const checkpointed = first.snapshot();
  assert.equal(checkpointed.totalPlays, 1);
  assert.equal(checkpointed.totalListenedMs, 6_000, 'checkpointed at the first threshold reached');

  // The laptop sleeps for a minute: only the bounded observation gap counts,
  // and that is written at the next checkpoint (15 s), not at the full 72 s.
  clock.advance(60_000);
  first.observe(playing(song, 66_000), clock.now());
  for (let elapsed = 68_000; elapsed <= 72_000; elapsed += 2_000) {
    clock.advance(2_000);
    first.observe(playing(song, elapsed), clock.now());
  }
  assert.equal(first.snapshot().totalListenedMs, 15_000);

  const crashedAt = clock.now();

  // A second Lilt starts without the first ever closing its row ("crash").
  // The play is kept at its last checkpoint instead of being dropped.
  const second = env.service(dbPath);
  second.setEnabled(true, clock.now());
  const recovered = second.snapshot();
  assert.equal(recovered.totalPlays, 1, 'the unfinished play is kept, not dropped');
  assert.equal(recovered.totalListenedMs, 15_000);
  assert.equal(recovered.history[0]?.title, 'Long Song');
  assert.equal(recovered.history[0]?.startedAt, crashedAt - 72_000);
  assert.equal(
    6_000 + STATS_MAX_OBSERVATION_GAP_MS + 6_000,
    15_000,
    'the gap was capped at three seconds and the rest of the samples counted normally',
  );

  // A play left open below five seconds is dropped by the same recovery.
  second.observe(playing(song), clock.now());
  clock.advance(2_000);
  second.observe(playing(song, 2_000), clock.now());
  const third = env.service(dbPath);
  third.setEnabled(true, clock.now());
  assert.equal(third.snapshot().totalPlays, 1, 'an unfinished short blip does not count');
});

test('StatisticsService stops counting while paused or turned off, and notices a song restarting', (t: TestContext) => {
  const clock = makeClock(new Date(2026, 11, 22, 18, 30, 0, 0));
  const env = makeEnv(t, 'stats-pause', clock.now);
  const song = makeTrack({ title: 'Pause Song', artist: 'Pause Artist' });
  const stats = env.service(join(env.dir, 'statistics.db'), {
    minPlayMs: 1_000,
    checkpointMs: 1_000,
    historyLimit: 3,
    topLimit: 2,
    maxObservationGapMs: 60_000,
  });
  stats.setEnabled(true, clock.now());

  // Four seconds of play, then a ten-second pause: the pause adds nothing.
  stats.observe(playing(song), clock.now());
  clock.advance(4_000);
  stats.observe(paused(song, 4_000), clock.now());
  assert.equal(stats.snapshot().totalPlays, 1);
  assert.equal(stats.snapshot().totalListenedMs, 4_000);
  clock.advance(10_000);
  stats.observe(paused(song, 4_000), clock.now());
  assert.equal(stats.snapshot().totalListenedMs, 4_000, 'paused time is not listening time');

  // Resuming does not count the paused gap either.
  clock.advance(1_000);
  stats.observe(playing(song, 5_000), clock.now());
  clock.advance(2_000);
  stats.observe(STOPPED, clock.now());
  assert.equal(stats.snapshot().totalListenedMs, 6_000);
  assert.equal(stats.snapshot().totalPlays, 1);

  // A jump from near the end back to the start is the song starting again.
  const short = makeTrack({ title: 'Loop', artist: 'Loop Artist', durationMs: 10_000 });
  stats.observe(playing(short, 8_000), clock.now());
  for (let i = 0; i < 4; i++) {
    clock.advance(1_000);
    stats.observe(playing(short, 9_000), clock.now());
  }
  assert.equal(stats.snapshot().history.filter((entry) => entry.title === 'Loop').length, 1);

  clock.advance(1_000);
  stats.observe(playing(short, 500), clock.now());
  for (let i = 0; i < 4; i++) {
    clock.advance(1_000);
    stats.observe(playing(short, 1_500 + i * 1_000), clock.now());
  }
  stats.observe(STOPPED, clock.now());
  assert.equal(stats.snapshot().totalPlays, 3, 'the loop counted twice');
  assert.equal(stats.snapshot().history.length, 3, 'history honours the configured limit');
  assert.equal(stats.snapshot().topArtists.length, 2, 'top artists honours the configured limit');

  // Turning recording off finishes the play and leaves saved counts alone.
  const saved = stats.snapshot().totalListenedMs;
  stats.observe(playing(song), clock.now());
  clock.advance(2_000);
  stats.setEnabled(false, clock.now());
  const afterOff = stats.snapshot();
  assert.equal(afterOff.enabled, false);
  assert.equal(afterOff.totalListenedMs, saved + 2_000, 'the play in progress is kept');
  const totalsWhileOff = afterOff.totalListenedMs;

  clock.advance(20_000);
  stats.observe(playing(makeTrack({ title: 'Ignored', artist: 'Nobody' })), clock.now());
  clock.advance(10_000);
  stats.observe(playing(makeTrack({ title: 'Ignored', artist: 'Nobody' }), 10_000), clock.now());
  stats.observe(STOPPED, clock.now());
  assert.equal(stats.snapshot().totalListenedMs, totalsWhileOff);
  assert.equal(stats.snapshot().history.some((entry) => entry.title === 'Ignored'), false);

  // Turning it back on starts fresh on the next sample.
  stats.setEnabled(true, clock.now());
  stats.observe(playing(makeTrack({ title: 'Counted Again', artist: 'Artist' })), clock.now());
  clock.advance(1_500);
  stats.observe(STOPPED, clock.now());
  assert.equal(stats.snapshot().history[0]?.title, 'Counted Again');
});

test('StatisticsService rolls the seven-day chart over at local midnight', (t: TestContext) => {
  const clock = makeClock(new Date(2026, 11, 23, 23, 50, 0, 0));
  const env = makeEnv(t, 'stats-days', clock.now);
  const stats = env.service(join(env.dir, 'statistics.db'), { maxObservationGapMs: 60_000 });
  stats.setEnabled(true, clock.now());

  stats.observe(playing(makeTrack({ title: 'Late Song' })), clock.now());
  clock.advance(30_000);
  stats.observe(STOPPED, clock.now());

  const firstDay = localDateKey(clock.now());
  let snapshot = stats.snapshot();
  assert.equal(snapshot.last7Days[6]?.date, firstDay);
  assert.equal(snapshot.last7Days[6]?.listenedMs, 30_000);
  assert.equal(snapshot.last7Days[6]?.plays, 1);

  // Cross midnight: the same service now reports yesterday's data one column back.
  clock.set(new Date(2026, 11, 24, 0, 5, 0, 0).getTime());
  const secondDay = localDateKey(clock.now());
  snapshot = stats.snapshot();
  assert.notEqual(firstDay, secondDay);
  assert.equal(snapshot.last7Days[6]?.date, secondDay);
  assert.equal(snapshot.last7Days[6]?.listenedMs, 0);
  assert.equal(snapshot.last7Days[5]?.date, firstDay);
  assert.equal(snapshot.last7Days[5]?.listenedMs, 30_000);
  assert.equal(snapshot.totalListenedMs, 30_000, 'the totals still include yesterday');
});

test('StatisticsService clears saved plays, replaces corrupt files and leaves newer schemas alone', (t: TestContext) => {
  const clock = makeClock(new Date(2026, 11, 25, 12, 0, 0, 0));
  const env = makeEnv(t, 'stats-repair', clock.now);
  const dbPath = join(env.dir, 'statistics.db');

  // --- Clear on a healthy database -----------------------------------------
  const stats = env.service(dbPath, { maxObservationGapMs: 60_000 });
  stats.setEnabled(true, clock.now());
  stats.observe(playing(makeTrack({ title: 'Kept Until Reset' })), clock.now());
  clock.advance(8_000);
  stats.observe(STOPPED, clock.now());
  assert.equal(stats.snapshot().totalPlays, 1);

  stats.clear();
  let snapshot = stats.snapshot();
  assert.equal(snapshot.available, true);
  assert.equal(snapshot.totalPlays, 0);
  assert.equal(snapshot.totalListenedMs, 0);
  assert.deepEqual(snapshot.history, []);
  assert.equal(snapshot.enabled, true, 'clearing keeps the recording preference');
  // Recording continues normally afterwards.
  stats.observe(playing(makeTrack({ title: 'After Reset' })), clock.now());
  clock.advance(7_000);
  stats.observe(STOPPED, clock.now());
  snapshot = stats.snapshot();
  assert.equal(snapshot.totalPlays, 1);
  assert.equal(snapshot.history[0]?.title, 'After Reset');
  stats.stop(clock.now());

  // --- A newer schema is reported and never overwritten ---------------------
  const newerPath = join(env.dir, 'newer.db');
  const raw = new DatabaseSync(newerPath);
  raw.exec('PRAGMA user_version = 99; CREATE TABLE future (x TEXT); INSERT INTO future VALUES (\'keep me\');');
  raw.close();

  const newer = env.service(newerPath);
  newer.setEnabled(true, clock.now());
  snapshot = newer.snapshot();
  assert.equal(snapshot.available, false);
  assert.match(snapshot.error ?? '', /schema 99/);
  assert.equal(newer.available, false);
  assert.throws(() => newer.clear(), /newer version of Lilt/);
  const checkRaw = new DatabaseSync(newerPath);
  assert.equal((checkRaw.prepare('PRAGMA user_version').get() as { user_version: number }).user_version, 99);
  assert.deepEqual({ ...(checkRaw.prepare('SELECT x FROM future').get() as object) }, { x: 'keep me' });
  checkRaw.close();

  // --- A corrupt file is replaced by clear() --------------------------------
  const corruptPath = join(env.dir, 'corrupt.db');
  writeFileSync(corruptPath, 'this is definitely not a SQLite database', 'utf8');
  const broken = env.service(corruptPath);
  snapshot = broken.snapshot();
  assert.equal(snapshot.available, false);
  assert.ok((snapshot.error ?? '').length > 0);
  assert.equal(existsSync(corruptPath), true);
  broken.clear();
  snapshot = broken.snapshot();
  assert.equal(snapshot.available, true);
  assert.equal(snapshot.error, null);
  assert.equal(snapshot.schemaVersion, STATS_SCHEMA_VERSION);
  assert.equal(snapshot.totalPlays, 0);
  broken.setEnabled(true, clock.now());
  broken.observe(playing(makeTrack({ title: 'Fresh Start' })), clock.now());
  clock.advance(2_000);
  broken.observe(playing(makeTrack({ title: 'Fresh Start' }), 2_000), clock.now());
  clock.advance(2_000);
  broken.observe(playing(makeTrack({ title: 'Fresh Start' }), 4_000), clock.now());
  clock.advance(2_000);
  broken.observe(playing(makeTrack({ title: 'Fresh Start' }), 6_000), clock.now());
  broken.observe(STOPPED, clock.now());
  assert.equal(broken.snapshot().history[0]?.title, 'Fresh Start');
});

test('StatisticsService uses the documented defaults and a fresh database starts at schema 1', (t: TestContext) => {
  const env = makeEnv(t, 'stats-defaults', Date.now);
  const stats = env.service(join(env.dir, 'nested', 'statistics.db'));
  assert.equal(stats.available, true);
  assert.equal(stats.schemaVersion, 1);
  assert.equal(MIN_TRACKED_PLAY_MS, 5_000);
  assert.equal(STATS_CHECKPOINT_MS, 10_000);
  assert.equal(STATS_MAX_OBSERVATION_GAP_MS, 3_000);
  assert.equal(STATS_SCHEMA_VERSION, 1);
  const snapshot = stats.snapshot();
  assert.equal(snapshot.enabled, false, 'recording waits for setEnabled(true)');
  assert.equal(snapshot.historyLimit, 8);
  assert.equal(snapshot.last7Days.length, 7);
  for (let index = 0; index < 7; index++) {
    const day = snapshot.last7Days[index];
    assert.equal(day?.listenedMs, 0);
    assert.equal(day?.plays, 0);
  }
  assert.equal(snapshot.firstPlayedAt, null);
  assert.equal(snapshot.lastPlayedAt, null);
});

test('StatisticsService stores cover art for recently played rows, migrates old databases and backfills earlier plays', (t: TestContext) => {
  const clock = makeClock(new Date(2026, 11, 28, 18, 0, 0, 0));
  const env = makeEnv(t, 'stats-artwork', clock.now);
  const dbPath = join(env.dir, 'statistics.db');

  // A 2.3.x database created before artwork_url existed, with one saved play.
  const old = new DatabaseSync(dbPath);
  old.exec(`
    CREATE TABLE plays (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      track_key TEXT NOT NULL,
      artist_key TEXT NOT NULL,
      title TEXT NOT NULL,
      artist TEXT NOT NULL,
      album TEXT NOT NULL DEFAULT '',
      duration_ms INTEGER NOT NULL DEFAULT 0,
      started_at INTEGER NOT NULL,
      ended_at INTEGER,
      listened_ms INTEGER NOT NULL DEFAULT 0,
      completed INTEGER NOT NULL DEFAULT 0
    );
    PRAGMA user_version = 1;
  `);
  old
    .prepare(
      `INSERT INTO plays (track_key, artist_key, title, artist, album, duration_ms, started_at, ended_at, listened_ms, completed)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run('smtc:Old Artist|Old Song', 'old artist', 'Old Song', 'Old Artist', 'Old Album', 180_000, clock.now() - 60_000, clock.now() - 30_000, 30_000, 0);
  old.close();

  const stats = env.service(dbPath, { maxObservationGapMs: 60_000 });
  assert.equal(stats.available, true);
  assert.equal(stats.schemaVersion, 1, 'adding the artwork column stays within schema 1');
  const migrated = stats.snapshot();
  assert.equal(migrated.history[0]?.title, 'Old Song');
  assert.equal(migrated.history[0]?.artworkUrl, '', 'old plays simply have no cover art yet');

  // A new play with no art at first; the lookup fills it in a moment later and
  // also backfills the older play of the same track.
  const track = makeTrack({ title: 'New Song', artist: 'New Artist', artworkUrl: '' });
  stats.setEnabled(true, clock.now());
  clock.advance(1_000);
  stats.observe(playing(track), clock.now());
  clock.advance(10_000);
  stats.observe(playing(track, 10_000), clock.now());
  const art = 'https://img.test/cover/600x600bb.jpg';
  stats.setArtwork(track.id, art);
  let snapshot = stats.snapshot();
  assert.equal(snapshot.history[0]?.title, 'New Song');
  assert.equal(snapshot.history[0]?.artworkUrl, art, 'the in-progress play already shows its artwork');
  assert.equal(snapshot.history[1]?.title, 'Old Song');
  assert.equal(snapshot.history[1]?.artworkUrl, '', 'a different track is left alone');

  // Finish that play, then play the same song again without art in the
  // snapshot: the stored cover art is kept and reused by setArtwork.
  clock.advance(10_000);
  stats.observe(STOPPED, clock.now());
  clock.advance(5_000);
  const again = makeTrack({ title: 'New Song', artist: 'New Artist', artworkUrl: '' });
  stats.observe(playing(again), clock.now());
  clock.advance(10_000);
  stats.observe(playing(again, 10_000), clock.now());
  stats.setArtwork(again.id, 'https://img.test/other/600x600bb.jpg');
  snapshot = stats.snapshot();
  assert.equal(snapshot.history.filter((entry) => entry.title === 'New Song').length, 2);
  for (const entry of snapshot.history.filter((item) => item.title === 'New Song')) {
    assert.equal(entry.artworkUrl, 'https://img.test/other/600x600bb.jpg', 'earlier plays of the track get the same cover art');
  }

  // The artwork column survives a restart and is restored from a backup copy.
  stats.stop(clock.now());
  const reopened = env.service(dbPath);
  assert.equal(reopened.snapshot().history.find((entry) => entry.title === 'New Song')?.artworkUrl, 'https://img.test/other/600x600bb.jpg');
  assert.equal(reopened.snapshot().history.find((entry) => entry.title === 'Old Song')?.artworkUrl, '');
});
