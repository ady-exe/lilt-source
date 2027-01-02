import { join } from 'node:path';
import { ArtworkService } from './artwork.ts';
import {
  CARD_LAYOUT_VALUES,
  DEFAULT_CONFIG,
  SHORTCUT_ACTIONS,
  STATUS_DISPLAY_VALUES,
  validateConfigPatch,
  type AccentName,
  type AppConfig,
  type CardLayout,
  type ShortcutConfig,
  type StatusDisplay,
} from './config.ts';
import { buildDiagnostics, type DiagnosticsReport } from './diagnostics.ts';
import { UserError } from './errors.ts';
import { LocalPlayer, type PlaybackSource } from './local/player.ts';
import type { Log } from './log.ts';
import { LyricsService, lrclibFetcher } from './lyrics/service.ts';
import { clampPosition, lyricDisplayFor, positionAt } from './nowPlaying.ts';
import {
  buildActivity,
  buildTestActivity,
  previewActivity,
  shouldDeferArtworkChange,
  type ActivityInput,
  type ActivityResult,
  type DiscordPreview,
} from './presence/activity.ts';
import { DiscordIpc } from './presence/discord.ts';
import { LyricGrouper } from './presence/planner.ts';
import { PresencePublisher, type PublisherStatus } from './presence/publisher.ts';
import { DashboardServer, type DashboardAssets } from './server/server.ts';
import { SpotifyLinkService } from './spotifyLink.ts';
import { StartupSetting, type StartupStatus } from './startup.ts';
import { emptyListeningStats, STATS_SCHEMA_VERSION, StatisticsService, type ListeningStats } from './stats.ts';
import type { Store } from './store.ts';
import { trackKey } from './track.ts';
import type {
  CurrentLyrics,
  DiscordStatus,
  PlaybackAction,
  PlaybackControls,
  PlaybackSnapshot,
  PlayerUpdate,
  SpotifyStatus,
  Track,
} from './types.ts';
import { UpdateService, type HostUpdateState, type UpdateState } from './update.ts';
import { APP_VERSION } from './version.ts';

export const DEFAULT_DASHBOARD_PORT = 43820;

const TICK_MS = 100;
const LOADING_HOLD_MS = 1500;
const LYRIC_RETRY_MS = 20_000;
const ARTWORK_RETRY_MS = 3000;
const MAX_ARTWORK_RETRIES = 2;
const TEST_PRESENCE_MS = 8000;

const NO_CONTROLS: PlaybackControls = { playPause: false, next: false, previous: false, seek: false };
const PLAYBACK_ACTIONS: readonly PlaybackAction[] = ['playPause', 'next', 'previous'];

function defaultUpdateDir(store: Store): string {
  const env = process.env.LILT_UPDATE_DIR;
  if (env) return env;
  if (process.platform === 'win32') {
    const local = process.env.LOCALAPPDATA;
    if (local) return join(local, 'Lilt', 'updates');
  }
  return join(store.dir, 'updates');
}

/** Sample song shown in the dashboard's Discord preview while nothing plays. */
const PREVIEW_TRACK: Track = {
  id: 'preview',
  kind: 'track',
  title: 'Blinding Lights',
  artist: 'The Weeknd',
  album: 'After Hours',
  artworkUrl:
    'https://is1-ssl.mzstatic.com/image/thumb/Music125/v4/6f/bc/e6/6fbce6c4-c38c-72d8-4fd0-66cfff32f679/20UMGIM12176.rgb.jpg/600x600bb.jpg',
  url: 'https://open.spotify.com/track/0VjIjW4GlUZAMYd2vXMi3b',
  durationMs: 200_040,
};
const PREVIEW_LINE = "I've been on my own for long enough";

export function resolveDashboardPort(): number {
  const raw = process.env.LILT_PORT;
  if (!raw) return DEFAULT_DASHBOARD_PORT;
  const value = Number(raw);
  if (Number.isInteger(value) && value >= 0 && value <= 65535) return value;
  return DEFAULT_DASHBOARD_PORT;
}

export interface LiltAppOptions {
  store: Store;
  log: Log;
  /** Dashboard page, stylesheet, script and logo to serve. */
  assets: DashboardAssets;
  port?: number;
  fetchImpl?: typeof fetch;
  nowMonotonic?: () => number;
  nowEpoch?: () => number;
  /** Where playback samples come from. Defaults to the platform media helper (SMTC/MPRIS). */
  playbackSource?: PlaybackSource;
  /** Called (on the next turn) after the desktop app asks Lilt to quit. */
  onQuitRequested?: () => void;
  /** Lets tests replace the update checker/downloader. */
  updates?: UpdateService;
  /** Lets tests replace the Start with Windows reader/writer. */
  startup?: StartupSetting;
}

type DesiredUpdate = { kind: 'set'; value: ActivityResult | null } | { kind: 'hold' };

export type ResetScope = 'statistics' | 'logs' | 'everything';
export const RESET_SCOPES: readonly ResetScope[] = ['statistics', 'logs', 'everything'];

export interface DashboardState {
  version: string;
  platform: NodeJS.Platform;
  dataDir: string;
  logPath: string;
  statisticsPath: string;
  dashboardUrl: string;
  config: AppConfig;
  spotify: SpotifyStatus;
  discord: {
    configured: boolean;
    connected: boolean;
    user: string | null;
    error: string | null;
    rpcError: string | null;
  };
  presence: PublisherStatus & { testActive: boolean; artworkDeferred: boolean; paused: boolean };
  absence: 'nothing' | 'ad' | null;
  nowPlaying: {
    track: Track;
    isPlaying: boolean;
    positionMs: number;
    durationMs: number;
    lyrics: ReturnType<typeof lyricDisplayFor>;
    controls: PlaybackControls;
  } | null;
  /** How the status looks for every card layout and member-list status text. */
  discordPreviews: Record<CardLayout, Record<StatusDisplay, DiscordPreview>>;
  /** Local listening counts, kept in statistics.db in the data folder. */
  statistics: ListeningStats;
  /** Live health checks and the newest log lines. */
  diagnostics: DiagnosticsReport;
  /** The separate safety-copy folder (Documents\Lilt Backups by default). */
  backupDir: string;
  /** Per-user autostart entry (Windows Run key or Linux XDG autostart). */
  startup: StartupStatus;
  /** In-app update checker and downloader. */
  update: UpdateState;
}

/** Small, cheap snapshot the desktop host polls for the tray and updater. */
export interface HostState {
  version: string;
  playing: boolean;
  isPlaying: boolean;
  title: string | null;
  artist: string | null;
  artworkUrl: string | null;
  positionMs: number;
  durationMs: number;
  controls: PlaybackControls;
  presencePaused: boolean;
  openOnPlay: boolean;
  miniPlayer: boolean;
  notifyTrackChange: boolean;
  /** Accent name so the native mini-player and notification match Customize. */
  accent: AccentName;
  shortcuts: ShortcutConfig;
  quitRequested: boolean;
  update: HostUpdateState;
}

/**
 * The conductor. It owns the local playback listener, the lyric lookup, the
 * Discord connection and the local dashboard, and on every tick works out
 * what single activity should be on Discord right now.
 */
export class LiltApp {
  private readonly store: Store;
  private readonly log: Log;
  private readonly fetchImpl: typeof fetch;
  private readonly nowMono: () => number;
  private readonly nowEpoch: () => number;
  private readonly onQuitRequested: (() => void) | null;

  private readonly player: LocalPlayer;
  private readonly artwork: ArtworkService;
  private readonly spotifyLinks: SpotifyLinkService;
  private readonly lyrics: LyricsService;
  private readonly publisher: PresencePublisher;
  private readonly grouper = new LyricGrouper();
  /** Opened in start(), once this process owns the dashboard port. */
  private stats: StatisticsService | null = null;
  private readonly server: DashboardServer;
  private readonly startup: StartupSetting;
  private readonly updates: UpdateService;
  private readonly hosted: boolean;
  private hostQuitRequested = false;

  private config: AppConfig;
  private discord: DiscordIpc | null = null;
  private playback: PlaybackSnapshot | null = null;
  private absence: 'nothing' | 'ad' | null = null;
  private spotifyStatus: SpotifyStatus = { detected: false, error: null };
  private discordStatus: DiscordStatus = { connected: false, user: null, error: null };
  private discordRpcError: string | null = null;
  private currentLyrics: CurrentLyrics | null = null;
  private lyricStartedAtEpoch = 0;
  private lyricLookupSequence = 0;
  private lyricRetryTimer: NodeJS.Timeout | null = null;
  private currentArtwork: { key: string; url: string } | null = null;
  private artworkSequence = 0;
  private artworkRetries = 0;
  private artworkRetryTimer: NodeJS.Timeout | null = null;
  private artworkLookupFailed = false;
  private currentSpotifyLink: { key: string; url: string } | null = null;
  private spotifyLinkSequence = 0;
  private testUntilEpoch = 0;

  /** The newest activity handed to the publisher, for detecting cosmetic edits. */
  private lastPresence: ActivityResult | null = null;
  private artworkDeferred = false;
  /** Runtime-only switch from the tray menu: stop sending anything to Discord. */
  private presencePaused = false;

  private started = false;
  private tickTimer: NodeJS.Timeout | null = null;

  constructor(options: LiltAppOptions) {
    this.store = options.store;
    this.log = options.log;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.nowMono = options.nowMonotonic ?? (() => performance.now());
    this.nowEpoch = options.nowEpoch ?? (() => Date.now());
    this.onQuitRequested = options.onQuitRequested ?? null;
    this.config = options.store.loadConfig();

    this.lyrics = new LyricsService(lrclibFetcher({ fetchImpl: this.fetchImpl }), this.log);
    this.artwork = new ArtworkService(this.fetchImpl, 100, (track, error) =>
      this.onArtworkFailure(track, error),
    );
    this.spotifyLinks = new SpotifyLinkService(this.fetchImpl, 100, (track, error) => {
      const key = trackKey(track);
      if (!this.playback || trackKey(this.playback.track) !== key) return;
      const detail = error instanceof Error ? error.message : String(error);
      this.log.warn(`Spotify page lookup failed for ${track.artist} — ${track.title}: ${detail}`);
    });
    this.publisher = new PresencePublisher({
      sender: {
        sendActivity: (activity) => this.discord?.sendActivity(activity) ?? false,
      },
      now: this.nowEpoch,
    });
    this.player = new LocalPlayer({
      source: options.playbackSource,
      onUpdate: (update) => this.onPlayerUpdate(update),
      onStatus: (status) => this.onPlayerStatus(status),
      nowEpoch: this.nowEpoch,
      nowMonotonic: this.nowMono,
      log: this.log,
    });

    this.hosted = process.env.LILT_HOSTED === '1';
    this.startup = options.startup ?? new StartupSetting();
    const autoUpdate = process.env.LILT_UPDATE_CHECK === '1';
    this.updates =
      options.updates ??
      new UpdateService({
        currentVersion: APP_VERSION,
        downloadDir: defaultUpdateDir(this.store),
        fetchImpl: this.fetchImpl,
        log: this.log,
        now: this.nowEpoch,
        autoCheck: () => autoUpdate && this.config.autoUpdateCheck,
        apiUrl: process.env.LILT_UPDATE_API_URL || undefined,
      });

    this.server = new DashboardServer(
      {
        getState: () => this.getState(),
        updateConfig: (input) => this.updateConfig(input),
        reconnectDiscord: () => this.reconnectDiscord(),
        testPresence: () => this.testPresence(),
        seekPlayback: (input) => this.seekPlayback(input),
        controlPlayback: (input) => this.controlPlayback(input),
        reconnectSpotify: () => this.reconnectSpotify(),
        resetLocalData: (input) => this.resetLocalData(input),
        setPresencePaused: (input) => this.setPresencePaused(input),
        setStartup: (input) => this.setStartup(input),
        checkForUpdates: () => this.checkForUpdates(),
        downloadUpdate: () => this.downloadUpdate(),
        installUpdate: () => this.installUpdate(),
        cancelUpdateInstall: (input) => this.cancelUpdateInstall(input),
        getUpdatePlan: () => this.updates.getInstallPlan(),
        getHostState: () => this.getHostState(),
        requestQuit: () => this.requestQuit(),
        requestStop: () => this.requestStop(),
      },
      { port: options.port ?? resolveDashboardPort(), log: this.log, assets: options.assets },
    );
  }

  get dashboardUrl(): string {
    return this.server.url;
  }

  async start(): Promise<void> {
    if (this.started) return;
    await this.server.start();
    this.started = true;

    // Statistics open only after the port belongs to this process, so a second
    // launch that just opens the running dashboard never touches the database.
    const stats = new StatisticsService({
      dbPath: this.store.statsPath,
      backupDir: this.store.backupDir,
      log: this.log,
      now: this.nowEpoch,
    });
    stats.setEnabled(this.config.statistics, this.nowEpoch());
    this.stats = stats;
    this.store.ensureDataVersion(STATS_SCHEMA_VERSION);

    this.tickTimer = setInterval(() => this.tick(), TICK_MS);
    this.bindDiscord();
    this.player.start();
    this.updates.start();
    this.tick();

    this.log.info(`Lilt ${APP_VERSION} is running. Dashboard: ${this.server.url}`);
    this.log.info(`Data folder: ${this.store.dir}`);
  }

  async stop(): Promise<void> {
    if (!this.started) return;
    this.started = false;
    if (this.tickTimer) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
    this.player.stop();
    this.clearPlayback();
    this.updates.stop();
    this.stats?.stop(this.nowEpoch());
    this.stats = null;

    // Leave Discord tidy: remove the activity before closing the pipe.
    this.publisher.clearImmediately();
    if (this.discord) {
      this.discord.removeAllListeners();
      this.discord.stop();
      this.discord = null;
    }

    await this.server.stop();
    this.log.info('Lilt stopped.');
  }

  // ---------------------------------------------------------------------------
  // Dashboard backend
  // ---------------------------------------------------------------------------

  private updateConfig(input: unknown): void {
    const patch = validateConfigPatch(input);
    const previous = this.config;
    const next: AppConfig = { ...previous, ...patch };
    if (patch.shortcuts) {
      const merged: ShortcutConfig = { ...previous.shortcuts, ...patch.shortcuts };
      const used = new Set<string>();
      for (const action of SHORTCUT_ACTIONS) {
        const value = merged[action];
        if (!value) continue;
        if (used.has(value)) throw new UserError('Each shortcut can only be used for one action.');
        used.add(value);
      }
      next.shortcuts = merged;
    }

    try {
      this.store.saveConfig(next);
    } catch (error) {
      this.log.error('Could not save settings', error);
      throw new UserError('Could not save settings. Check that the Lilt data folder is writable.');
    }
    this.config = next;

    const changed = (Object.keys(patch) as Array<keyof AppConfig>).filter((key) => next[key] !== previous[key]);
    if (changed.length > 0) this.log.info(`Settings saved (${changed.join(', ')}).`);

    if (next.statistics !== previous.statistics) {
      this.stats?.setEnabled(next.statistics, this.nowEpoch());
      this.log.info(next.statistics ? 'Statistics recording turned on.' : 'Statistics recording turned off.');
    }

    if (next.discordClientId !== previous.discordClientId) {
      this.bindDiscord();
    }
    if (next.autoUpdateCheck !== previous.autoUpdateCheck) {
      this.updates.refreshSchedule();
    }

    this.tick();
  }

  /**
   * Clear local data without uninstalling. "statistics" keeps settings and
   * logs, "logs" keeps settings and statistics, and "everything" returns Lilt
   * to a fresh install (default settings, no plays, empty log).
   */
  private resetLocalData(input: unknown): void {
    if (typeof input !== 'object' || input === null || Array.isArray(input)) {
      throw new UserError('Send the reset choice as a JSON object.');
    }
    const scope = (input as Record<string, unknown>).scope;
    if (typeof scope !== 'string' || !(RESET_SCOPES as readonly string[]).includes(scope)) {
      throw new UserError('Choose what to reset: statistics, logs or everything.');
    }
    const now = this.nowEpoch();
    const stats = this.stats;
    if (!stats) throw new UserError('Lilt is still starting. Try again in a moment.');

    if (scope === 'statistics' || scope === 'everything') {
      try {
        stats.clear();
      } catch (error) {
        this.log.error('Could not reset listening statistics', error);
        throw new UserError(
          error instanceof Error && error.message
            ? error.message
            : 'Could not reset listening statistics. Check that the Lilt data folder is writable.',
        );
      }
    }

    if (scope === 'logs' || scope === 'everything') {
      this.log.clear?.();
      this.store.clearHostLog();
    }

    if (scope === 'everything') {
      const previous = this.config;
      const next: AppConfig = { ...DEFAULT_CONFIG, shortcuts: { ...DEFAULT_CONFIG.shortcuts } };
      try {
        this.store.saveConfig(next);
        this.store.clearConfigHistory();
      } catch (error) {
        this.log.error('Could not reset settings', error);
        throw new UserError('Could not reset settings. Check that the Lilt data folder is writable.');
      }
      this.config = next;
      stats.setEnabled(next.statistics, now);
      this.store.ensureDataVersion(STATS_SCHEMA_VERSION);
      if (next.discordClientId !== previous.discordClientId) this.bindDiscord();
      this.updates.refreshSchedule();
      this.log.info('All local data was reset. Settings are back to defaults and statistics are recording again.');
      this.tick();
      return;
    }

    if (scope === 'statistics') {
      this.log.info('Listening statistics cleared. Settings and logs were kept.');
      return;
    }
    this.log.info('Logs cleared. Settings and statistics were kept.');
  }

  private reconnectDiscord(): void {
    if (!this.config.discordClientId) {
      throw new UserError('Add and save your Discord Application ID first.');
    }
    if (this.discord) {
      this.log.info('Reconnecting to Discord.');
      this.discord.requestReconnect();
    } else {
      this.bindDiscord();
    }
  }

  private testPresence(): void {
    if (!this.config.discordClientId) {
      throw new UserError('Add and save your Discord Application ID first.');
    }
    this.testUntilEpoch = this.nowEpoch() + TEST_PRESENCE_MS;
    this.tick();
  }

  /** Pause or resume sending anything to Discord (runtime only, not saved). */
  private setPresencePaused(input: unknown): void {
    if (typeof input !== 'object' || input === null || Array.isArray(input)) {
      throw new UserError('Send whether presence is paused as a JSON object.');
    }
    const paused = (input as Record<string, unknown>).paused;
    if (typeof paused !== 'boolean') {
      throw new UserError('Presence pause must be true or false.');
    }
    if (paused === this.presencePaused) return;
    this.presencePaused = paused;
    this.log.info(paused ? 'Discord presence paused from the desktop tray.' : 'Discord presence resumed from the desktop tray.');
    this.tick();
  }

  /**
   * Quit from the dashboard or a script. In the desktop app the host owns the
   * tray icon, so it is asked to shut everything down (and stop this service
   * with /api/app/stop). Running standalone, the service can stop itself.
   */
  private requestQuit(): void {
    if (this.hosted) {
      if (this.hostQuitRequested) return;
      this.hostQuitRequested = true;
      this.log.info('Quit requested from the dashboard.');
      return;
    }
    this.requestStop();
  }

  /** Ask the background service to shut down cleanly; main.ts owns process exit. */
  private requestStop(): void {
    this.log.info('Stopping Lilt.');
    const onQuitRequested = this.onQuitRequested;
    if (onQuitRequested) setImmediate(onQuitRequested);
  }

  /** Switch Spotify playback from the dashboard or the tray playback menu. */
  private async controlPlayback(input: unknown): Promise<void> {
    if (typeof input !== 'object' || input === null || Array.isArray(input)) {
      throw new UserError('Send the playback action as a JSON object.');
    }
    const action = (input as Record<string, unknown>).action;
    if (typeof action !== 'string' || !(PLAYBACK_ACTIONS as readonly string[]).includes(action)) {
      throw new UserError('Choose play/pause, next or previous.');
    }
    try {
      await this.player.control(action as PlaybackAction);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      this.log.warn(`Playback command failed: ${detail}`);
      const message = /^(Spotify|Could not|Lilt)/.test(detail) ? detail : `Could not control Spotify: ${detail}`;
      throw new UserError(message);
    }
    this.log.info(action === 'playPause' ? 'Play/pause sent to Spotify.' : action === 'next' ? 'Skipped to the next track.' : 'Went back to the previous track.');
    this.tick();
  }

  /** Restart the Windows media helper, for example after Spotify was restarted. */
  private reconnectSpotify(): void {
    this.log.info('Reconnecting to Spotify...');
    this.player.restart();
    this.tick();
  }

  private setStartup(input: unknown): StartupStatus {
    const label = process.platform === 'linux' ? 'Start at login' : 'Start with Windows';
    if (typeof input !== 'object' || input === null || Array.isArray(input)) {
      throw new UserError(`Send the ${label} choice as a JSON object.`);
    }
    const enabled = (input as Record<string, unknown>).enabled;
    if (typeof enabled !== 'boolean') throw new UserError(`${label} must be true or false.`);
    const status = this.startup.setEnabled(enabled);
    this.log.info(`${label} ${enabled ? 'enabled' : 'disabled'}.`);
    return status;
  }

  private async checkForUpdates(): Promise<void> {
    await this.updates.check(true);
  }

  private async downloadUpdate(): Promise<void> {
    try {
      await this.updates.download();
    } catch (error) {
      if (error instanceof UserError) throw error;
      this.log.warn(`Update download failed: ${error instanceof Error ? error.message : String(error)}`);
      throw new UserError("The update couldn't be downloaded. Check your internet connection and try again.");
    }
  }

  private installUpdate(): void {
    this.updates.requestInstall();
    this.tick();
  }

  private cancelUpdateInstall(input: unknown): void {
    const message = typeof input === 'object' && input !== null && !Array.isArray(input)
      ? (input as Record<string, unknown>).error
      : '';
    this.updates.cancelInstall(typeof message === 'string' ? message : '');
  }

  private getHostState(): HostState {
    const snapshot = this.playback;
    const shown = snapshot ? this.displayTrack(snapshot.track) : null;
    return {
      version: APP_VERSION,
      playing: Boolean(snapshot),
      isPlaying: Boolean(snapshot?.isPlaying),
      title: snapshot?.track.title ?? null,
      artist: snapshot?.track.artist ?? null,
      artworkUrl: shown?.artworkUrl || null,
      positionMs: snapshot ? positionAt(snapshot, this.nowMono()) : 0,
      durationMs: snapshot?.track.durationMs ?? 0,
      controls: snapshot?.controls ? { ...snapshot.controls } : { ...NO_CONTROLS },
      presencePaused: this.presencePaused,
      openOnPlay: this.config.openOnPlay,
      miniPlayer: this.config.miniPlayer,
      notifyTrackChange: this.config.notifyTrackChange,
      accent: this.config.accent,
      shortcuts: { ...this.config.shortcuts },
      quitRequested: this.hostQuitRequested,
      update: this.updates.getHostState(),
    };
  }

  private async seekPlayback(input: unknown): Promise<void> {
    if (typeof input !== 'object' || input === null || Array.isArray(input)) {
      throw new UserError('Send the seek position as a JSON object.');
    }
    const position = (input as Record<string, unknown>).positionMs;
    if (typeof position !== 'number' || !Number.isFinite(position)) {
      throw new UserError('Seek position must be a number of milliseconds.');
    }

    const snapshot = this.playback;
    if (!snapshot) throw new UserError('Nothing is playing in Spotify right now.');
    const durationMs = snapshot.track.durationMs;
    if (!(durationMs > 0)) throw new UserError('This track has no known length to seek within.');

    const targetMs = Math.round(position);
    if (targetMs < 0 || targetMs > durationMs) {
      throw new UserError('Seek position must be inside the song.');
    }

    const key = trackKey(snapshot.track);
    try {
      await this.player.seek(targetMs);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      this.log.warn(`Seek failed: ${detail}`);
      const message = /^(Spotify|Could not|Lilt)/.test(detail)
        ? detail
        : `Could not seek in Spotify: ${detail}`;
      throw new UserError(message);
    }

    // Move the local clock straight away so the lyric and Discord progress bar
    // follow the jump without waiting for the next SMTC sample.
    if (this.playback && trackKey(this.playback.track) === key) {
      this.playback = { ...this.playback, progressMs: targetMs, measuredAt: this.nowMono() };
    }
    this.log.info(`Seeked to ${(targetMs / 1000).toFixed(1)}s.`);
    this.tick();
  }

  // ---------------------------------------------------------------------------
  // Spotify (local media session) -> lyrics -> presence
  // ---------------------------------------------------------------------------

  private onPlayerStatus(status: SpotifyStatus): void {
    const previous = this.spotifyStatus;
    this.spotifyStatus = status;
    const changed = status.detected !== previous.detected || status.error !== previous.error;
    if (!changed) return;

    if (status.error) this.log.warn(`Spotify: ${status.error}`);
    else if (status.detected) this.log.info('Spotify desktop playback is live.');
    else if (previous.detected) this.log.info('Spotify desktop is not playing.');
  }

  private onPlayerUpdate(update: PlayerUpdate): void {
    // Statistics are updated as playback happens; ads, silence and helper
    // failures finish the current play before the display state is cleared.
    this.stats?.observe(update, this.nowEpoch());

    if (update.kind !== 'track') {
      if (this.playback) {
        this.log.info(update.kind === 'ad' ? 'Advertisement playing; hiding the status.' : 'Playback stopped.');
        this.playback = null;
        this.absence = update.kind;
        this.clearTrackState();
      } else if (this.absence !== update.kind) {
        this.absence = update.kind;
      }
      return;
    }

    const snapshot = update.snapshot;
    const key = trackKey(snapshot.track);

    this.playback = snapshot;
    this.absence = null;

    // Polls for the same song keep the lyrics and art we already have. A new
    // song (or the same song after a stop) gets fresh lookups.
    if (this.currentLyrics?.key !== key) {
      this.log.info(`Now playing: ${snapshot.track.artist} — ${snapshot.track.title}`);
      this.beginLyricsLookup(snapshot.track);
      this.beginArtworkLookup(snapshot.track);
      this.beginSpotifyLinkLookup(snapshot.track);
    }
  }

  private beginLyricsLookup(track: Track, isRetry = false): void {
    const key = trackKey(track);
    if (!isRetry && this.currentLyrics?.key === key) return;

    this.clearLyricRetryTimer();
    const sequence = ++this.lyricLookupSequence;
    this.currentLyrics = { key, status: 'loading' };
    this.lyricStartedAtEpoch = this.nowEpoch();

    void this.lyrics.get(track).then((result) => {
      if (sequence !== this.lyricLookupSequence) return;
      if (!this.playback || trackKey(this.playback.track) !== key) return;

      this.currentLyrics = { key, ...result };
      if (result.status === 'error') {
        this.scheduleLyricRetry(track, key);
      } else if (result.status === 'synced') {
        this.log.info(`Synced lyrics found for ${track.artist} — ${track.title} (${result.lines.length} lines).`);
      } else if (result.status === 'instrumental') {
        this.log.info(`LRCLIB marks ${track.title} as instrumental.`);
      } else {
        this.log.info(`No synced lyrics for ${track.artist} — ${track.title}.`);
      }
    });
  }

  private beginArtworkLookup(track: Track, isRetry = false): void {
    const key = trackKey(track);
    if (!isRetry) this.artworkRetries = 0;
    this.artworkLookupFailed = false;
    this.clearArtworkRetryTimer();
    const sequence = ++this.artworkSequence;
    this.currentArtwork = null;

    // Cover art is a nice extra: a miss or an offline lookup just means no art.
    void this.artwork.get(track).then((url) => {
      if (sequence !== this.artworkSequence) return;
      if (!this.playback || trackKey(this.playback.track) !== key) return;
      if (!url) {
        if (!this.artworkLookupFailed && track.kind === 'track') {
          this.log.info(`No cover art found for ${track.artist} — ${track.title}.`);
        }
        return;
      }
      this.currentArtwork = { key, url };
      this.stats?.setArtwork(track.id, url);
      this.tick();
      if (track.kind === 'track') {
        this.log.info(`Cover art found for ${track.artist} — ${track.title}.`);
      }
    });
  }

  private beginSpotifyLinkLookup(track: Track): void {
    const key = trackKey(track);
    const sequence = ++this.spotifyLinkSequence;
    this.currentSpotifyLink = null;

    void this.spotifyLinks.get(track).then((url) => {
      if (sequence !== this.spotifyLinkSequence) return;
      if (!this.playback || trackKey(this.playback.track) !== key) return;
      if (!url) return;
      this.currentSpotifyLink = { key, url };
      if (track.kind === 'track') {
        this.log.info(`Spotify page found for ${track.artist} — ${track.title}.`);
      }
      this.tick();
    });
  }

  private onArtworkFailure(track: Track, error: unknown): void {
    const key = trackKey(track);
    if (!this.playback || trackKey(this.playback.track) !== key) return;
    this.artworkLookupFailed = true;
    const detail = error instanceof Error ? error.message : String(error);
    if (this.artworkRetries >= MAX_ARTWORK_RETRIES) {
      this.log.warn(`Cover art lookup failed for ${track.artist} — ${track.title}: ${detail}`);
      return;
    }
    this.log.warn(`Cover art lookup failed for ${track.artist} — ${track.title}: ${detail} Retrying shortly.`);
    this.scheduleArtworkRetry(track, key, this.artworkSequence);
  }

  private scheduleArtworkRetry(track: Track, key: string, sequence: number): void {
    this.clearArtworkRetryTimer();
    const delay = ARTWORK_RETRY_MS * (this.artworkRetries + 1);
    this.artworkRetryTimer = setTimeout(() => {
      this.artworkRetryTimer = null;
      if (sequence !== this.artworkSequence) return;
      if (!this.playback || trackKey(this.playback.track) !== key) return;
      this.artworkRetries++;
      this.log.info(`Retrying cover art lookup for ${track.artist} — ${track.title}.`);
      this.beginArtworkLookup(track, true);
    }, delay);
    this.artworkRetryTimer.unref?.();
  }

  private clearArtworkRetryTimer(): void {
    if (this.artworkRetryTimer) {
      clearTimeout(this.artworkRetryTimer);
      this.artworkRetryTimer = null;
    }
  }

  private scheduleLyricRetry(track: Track, key: string): void {
    this.clearLyricRetryTimer();
    this.lyricRetryTimer = setTimeout(() => {
      this.lyricRetryTimer = null;
      if (!this.playback || trackKey(this.playback.track) !== key) return;
      if (this.currentLyrics?.key !== key || this.currentLyrics.status !== 'error') return;
      this.log.info(`Retrying lyric lookup for ${track.artist} — ${track.title}.`);
      this.beginLyricsLookup(track, true);
    }, LYRIC_RETRY_MS);
  }

  private clearLyricRetryTimer(): void {
    if (this.lyricRetryTimer) {
      clearTimeout(this.lyricRetryTimer);
      this.lyricRetryTimer = null;
    }
  }

  private clearLyricsState(): void {
    this.clearLyricRetryTimer();
    this.lyricLookupSequence++;
    this.currentLyrics = null;
    this.lyricStartedAtEpoch = 0;
    this.grouper.reset();
  }

  private clearArtworkState(): void {
    this.clearArtworkRetryTimer();
    this.artworkRetries = 0;
    this.artworkSequence++;
    this.currentArtwork = null;
  }

  private clearTrackState(): void {
    this.clearLyricsState();
    this.clearArtworkState();
    this.spotifyLinkSequence++;
    this.currentSpotifyLink = null;
  }

  private clearPlayback(): void {
    this.playback = null;
    this.absence = null;
    this.clearTrackState();
  }

  /** The current track with cover art and its Spotify page attached once found. */
  private displayTrack(track: Track): Track {
    const key = trackKey(track);
    const artwork = this.currentArtwork;
    const link = this.currentSpotifyLink;
    let shown = track;
    if (artwork?.key === key && artwork.url && artwork.url !== shown.artworkUrl) {
      shown = { ...shown, artworkUrl: artwork.url };
    }
    if (link?.key === key && link.url && link.url !== shown.url) {
      shown = { ...shown, url: link.url };
    }
    return shown;
  }

  // ---------------------------------------------------------------------------
  // Presence loop
  // ---------------------------------------------------------------------------

  private bindDiscord(): void {
    if (this.discord) {
      this.discord.removeAllListeners();
      this.discord.stop();
      this.discord = null;
    }
    this.publisher.handleDisconnected();
    this.discordStatus = { connected: false, user: null, error: null };
    this.discordRpcError = null;

    const clientId = this.config.discordClientId;
    if (!clientId) return;

    const ipc = new DiscordIpc(clientId, { log: this.log });
    ipc.on('status', (status: DiscordStatus) => {
      if (this.discord !== ipc) return;
      this.discordStatus = status;
      if (status.connected) this.publisher.handleConnected();
      else this.publisher.handleDisconnected();
      this.tick();
    });
    ipc.on('rpcError', (message: string) => {
      if (this.discord !== ipc) return;
      this.discordRpcError = message;
      this.log.warn(`Discord rejected an update: ${message}`);
    });

    this.discord = ipc;
    ipc.start();
  }

  private tick(): void {
    if (!this.started) return;
    const desired = this.computeDesired();
    if (desired.kind !== 'set') return;

    const next = desired.value;
    const recentSends = this.publisher.getRecentSends().length;
    if (shouldDeferArtworkChange(this.lastPresence, next, recentSends)) {
      // Keep the previous activity on Discord for now. Artwork is cosmetic,
      // and spending a slot on it while the window is busy would make the
      // planner's lyric blocks wait. It will ride along with the next lyric,
      // settings or other essential update, or go out once the window clears.
      this.artworkDeferred = true;
      return;
    }

    this.artworkDeferred = false;
    this.publisher.setDesired(next);
    this.lastPresence = next;
  }

  private computeDesired(): DesiredUpdate {
    const nowMono = this.nowMono();
    const nowEpoch = this.nowEpoch();

    if (!this.config.discordClientId) return { kind: 'set', value: null };
    if (this.presencePaused) return { kind: 'set', value: null };

    if (nowEpoch < this.testUntilEpoch) {
      return { kind: 'set', value: buildTestActivity(this.config.statusDisplay) };
    }

    const snapshot = this.playback;
    if (!snapshot) return { kind: 'set', value: null };
    if (!snapshot.isPlaying && !this.config.showWhenPaused) return { kind: 'set', value: null };

    const track = this.displayTrack(snapshot.track);
    const key = trackKey(track);
    const lyrics = this.currentLyrics?.key === key ? this.currentLyrics : null;

    // Don't spend a Discord update on "Finding lyrics…" if LRCLIB answers
    // quickly (cached lyrics answer instantly). Hold the previous activity for
    // a moment instead; after the timeout show the track with a placeholder.
    if ((!lyrics || lyrics.status === 'loading') && nowEpoch - this.lyricStartedAtEpoch < LOADING_HOLD_MS) {
      return { kind: 'hold' };
    }

    const positionMs = positionAt(snapshot, nowMono);
    const lyricPositionMs = clampPosition(positionMs - this.config.lyricDelayMs, track.durationMs);
    const display = lyricDisplayFor(lyrics, track, lyricPositionMs, this.config.instrumentalText);
    const line = this.currentLine(lyrics, display, track, lyricPositionMs, nowEpoch, snapshot.isPlaying);

    const activity = buildActivity({
      track,
      isPlaying: snapshot.isPlaying,
      positionMs,
      nowEpochMs: nowEpoch,
      line,
      listenButton: this.config.listenButton,
      links: this.config.links,
      instrumentalText: this.config.instrumentalText,
      statusDisplay: this.config.statusDisplay,
      cardLayout: this.config.cardLayout,
    });
    return { kind: 'set', value: activity };
  }

  /**
   * The lyric or status line to put in the activity. Synced lyrics may carry
   * a whole block of upcoming lines, planned ahead so Discord's update budget
   * (five per 20 seconds, at least four seconds apart) is never run dry in a
   * fast passage.
   */
  private currentLine(
    lyrics: CurrentLyrics | null,
    display: ReturnType<typeof lyricDisplayFor>,
    track: Track,
    lyricPositionMs: number,
    nowEpoch: number,
    isPlaying: boolean,
  ): string {
    let line = display.status === 'loading' ? this.config.instrumentalText : display.line;
    if (lyrics?.status === 'synced' && display.status === 'synced') {
      line = this.grouper.textFor(
        lyrics.lines,
        lyricPositionMs,
        track.durationMs,
        this.config.instrumentalText,
        nowEpoch,
        this.publisher.getRecentSends(),
        isPlaying,
      );
    }
    return line;
  }

  private getState(): DashboardState {
    const nowMono = this.nowMono();
    const nowEpoch = this.nowEpoch();
    const config: AppConfig = { ...this.config };

    let nowPlaying: DashboardState['nowPlaying'] = null;
    let previewInput: ActivityInput | null = null;
    let previewExample = true;
    let lyricsForState: CurrentLyrics | null = null;
    const snapshot = this.playback;
    if (snapshot) {
      const key = trackKey(snapshot.track);
      const track = this.displayTrack(snapshot.track);
      const positionMs = positionAt(snapshot, nowMono);
      const lyrics = this.currentLyrics?.key === key ? this.currentLyrics : null;
      lyricsForState = lyrics;
      const lyricPositionMs = clampPosition(positionMs - config.lyricDelayMs, track.durationMs);
      const display = lyricDisplayFor(lyrics, track, lyricPositionMs, config.instrumentalText);
      nowPlaying = {
        track,
        isPlaying: snapshot.isPlaying,
        positionMs,
        durationMs: track.durationMs,
        lyrics: display,
        controls: snapshot.controls ? { ...snapshot.controls } : { ...NO_CONTROLS },
      };
      const line = this.currentLine(lyrics, display, track, lyricPositionMs, nowEpoch, snapshot.isPlaying);
      previewInput = {
        track,
        isPlaying: snapshot.isPlaying,
        positionMs,
        nowEpochMs: nowEpoch,
        line,
        listenButton: config.listenButton,
        links: config.links,
        instrumentalText: config.instrumentalText,
      };
      previewExample = false;
    }

    if (!previewInput) {
      previewInput = {
        track: PREVIEW_TRACK,
        isPlaying: true,
        positionMs: 51_400,
        nowEpochMs: nowEpoch,
        line: PREVIEW_LINE,
        listenButton: config.listenButton,
        links: config.links,
        instrumentalText: config.instrumentalText,
      };
    }

    const discordPreviews = {} as Record<CardLayout, Record<StatusDisplay, DiscordPreview>>;
    for (const cardLayout of CARD_LAYOUT_VALUES) {
      const previewsForLayout = {} as Record<StatusDisplay, DiscordPreview>;
      for (const statusDisplay of STATUS_DISPLAY_VALUES) {
        const previewActivityResult = buildActivity({ ...previewInput, cardLayout, statusDisplay });
        previewsForLayout[statusDisplay] = previewActivity(previewActivityResult, statusDisplay, {
          example: previewExample,
        });
      }
      discordPreviews[cardLayout] = previewsForLayout;
    }

    const statistics = this.stats?.snapshot() ?? emptyListeningStats();
    const spotify = { ...this.spotifyStatus };
    const discord = {
      configured: Boolean(config.discordClientId),
      connected: this.discordStatus.connected,
      user: this.discordStatus.user,
      error: this.discordStatus.error,
      rpcError: this.discordRpcError,
    };
    const presence = {
      ...this.publisher.getStatus(),
      testActive: nowEpoch < this.testUntilEpoch,
      artworkDeferred: this.artworkDeferred,
      paused: this.presencePaused,
    };
    const diagnostics = buildDiagnostics({
      now: nowEpoch,
      version: APP_VERSION,
      config,
      spotify,
      discord,
      presence,
      nowPlaying,
      lyrics: lyricsForState,
      absence: this.absence,
      statistics,
      recent: this.log.recent?.() ?? [],
      dataDir: this.store.dir,
      logPath: this.store.logPath,
    });

    return {
      version: APP_VERSION,
      platform: process.platform,
      dataDir: this.store.dir,
      logPath: this.store.logPath,
      statisticsPath: this.store.statsPath,
      dashboardUrl: this.server.url,
      config,
      spotify,
      discord,
      presence,
      absence: this.absence,
      nowPlaying,
      discordPreviews,
      statistics,
      diagnostics,
      backupDir: this.store.backupDir,
      startup: this.startup.getStatus(),
      update: this.updates.getState(),
    };
  }
}
