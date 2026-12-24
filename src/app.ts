import {
  validateConfigPatch,
  type AppConfig,
} from './config.ts';
import { UserError } from './errors.ts';
import type { Log } from './log.ts';
import { LyricsService, lrclibFetcher } from './lyrics/service.ts';
import { clampPosition, lyricDisplayFor } from './nowPlaying.ts';
import { buildActivity, buildTestActivity, type ActivityResult } from './presence/activity.ts';
import { DiscordIpc } from './presence/discord.ts';
import { PresencePublisher, type PublisherStatus } from './presence/publisher.ts';
import { DashboardServer, type DashboardAssets } from './server/server.ts';
import { SpotifyAuth, SpotifyAuthError } from './spotify/auth.ts';
import { positionAt, SpotifyPlayer } from './spotify/player.ts';
import type { Store } from './store.ts';
import { trackKey } from './track.ts';
import type {
  CurrentLyrics,
  DiscordStatus,
  PlaybackSnapshot,
  PlayerUpdate,
  SpotifyStatus,
} from './types.ts';
import { APP_VERSION } from './version.ts';

export const DEFAULT_DASHBOARD_PORT = 43820;

const TICK_MS = 100;
const LOADING_HOLD_MS = 1500;
const LYRIC_RETRY_MS = 20_000;
const PENDING_LOGIN_TTL_MS = 10 * 60_000;
const TEST_PRESENCE_MS = 8000;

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
  /** How often to ask Spotify what is playing. Mostly useful in tests. */
  pollMs?: number;
}

type DesiredUpdate = { kind: 'set'; value: ActivityResult | null } | { kind: 'hold' };

interface PendingLogin {
  verifier: string;
  redirectUri: string;
  createdAt: number;
}

export interface DashboardState {
  version: string;
  dataDir: string;
  logPath: string;
  dashboardUrl: string;
  redirectUri: string;
  config: AppConfig;
  spotify: {
    configured: boolean;
    loggedIn: boolean;
    connected: boolean;
    error: string | null;
    needsLogin: boolean;
  };
  discord: {
    configured: boolean;
    connected: boolean;
    user: string | null;
    error: string | null;
    rpcError: string | null;
  };
  presence: PublisherStatus & { testActive: boolean };
  absence: 'nothing' | 'ad' | null;
  nowPlaying: {
    track: PlaybackSnapshot['track'];
    isPlaying: boolean;
    positionMs: number;
    durationMs: number;
    lyrics: ReturnType<typeof lyricDisplayFor>;
  } | null;
}

/**
 * The conductor. It owns the Spotify poller, the lyric lookup, the Discord
 * connection and the local dashboard, and on every tick works out what one
 * single activity should be on Discord right now.
 */
export class LiltApp {
  private readonly store: Store;
  private readonly log: Log;
  private readonly fetchImpl: typeof fetch;
  private readonly nowMono: () => number;
  private readonly nowEpoch: () => number;

  private readonly auth: SpotifyAuth;
  private readonly player: SpotifyPlayer;
  private readonly lyrics: LyricsService;
  private readonly publisher: PresencePublisher;
  private readonly server: DashboardServer;

  private config: AppConfig;
  private discord: DiscordIpc | null = null;
  private playback: PlaybackSnapshot | null = null;
  private absence: 'nothing' | 'ad' | null = null;
  private spotifyStatus: SpotifyStatus = { connected: false, error: null, needsLogin: false };
  private discordStatus: DiscordStatus = { connected: false, user: null, error: null };
  private discordRpcError: string | null = null;
  private currentLyrics: CurrentLyrics | null = null;
  private lyricStartedAtEpoch = 0;
  private lyricLookupSequence = 0;
  private lyricRetryTimer: NodeJS.Timeout | null = null;
  private testUntilEpoch = 0;
  private readonly pendingLogins = new Map<string, PendingLogin>();

  private started = false;
  private tickTimer: NodeJS.Timeout | null = null;

  constructor(options: LiltAppOptions) {
    this.store = options.store;
    this.log = options.log;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.nowMono = options.nowMonotonic ?? (() => performance.now());
    this.nowEpoch = options.nowEpoch ?? (() => Date.now());
    this.config = options.store.loadConfig();

    this.auth = new SpotifyAuth(this.store, () => this.config.spotifyClientId, this.log, this.fetchImpl);
    this.lyrics = new LyricsService(lrclibFetcher({ fetchImpl: this.fetchImpl }), this.log);
    this.publisher = new PresencePublisher({
      sender: {
        sendActivity: (activity) => this.discord?.sendActivity(activity) ?? false,
      },
    });
    this.player = new SpotifyPlayer({
      getToken: (force) => this.auth.getAccessToken(force),
      onUpdate: (update) => this.onPlayerUpdate(update),
      onStatus: (status) => this.onPlayerStatus(status),
      onAuthLost: (error) => this.onAuthLost(error),
      fetchImpl: this.fetchImpl,
      log: this.log,
      pollMs: options.pollMs,
    });

    this.server = new DashboardServer(
      {
        getState: () => this.getState(),
        updateConfig: (input) => this.updateConfig(input),
        beginSpotifyLogin: () => this.beginSpotifyLogin(),
        completeSpotifyLogin: (input) => this.completeSpotifyLogin(input),
        logoutSpotify: () => this.logoutSpotify(),
        reconnectDiscord: () => this.reconnectDiscord(),
        testPresence: () => this.testPresence(),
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

    this.tickTimer = setInterval(() => this.tick(), TICK_MS);
    this.bindDiscord();
    this.startPlayerIfReady();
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
    this.clearLyricRetryTimer();
    this.clearLyricsState();
    this.player.stop();
    this.publisher.stop();

    // Leave Discord tidy: remove the activity before closing the pipe.
    this.discord?.sendActivity(null);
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

    try {
      this.store.saveConfig(next);
    } catch (error) {
      this.log.error('Could not save settings', error);
      throw new UserError('Could not save settings. Check that the Lilt data folder is writable.');
    }
    this.config = next;

    const changed = (Object.keys(patch) as Array<keyof AppConfig>).filter((key) => next[key] !== previous[key]);
    if (changed.length > 0) this.log.info(`Settings saved (${changed.join(', ')}).`);

    if (next.spotifyClientId !== previous.spotifyClientId) {
      // Saved tokens belong to the previous Spotify app, so start fresh.
      this.auth.logout();
      this.stopPlayer();
      this.clearPlayback();
      this.spotifyStatus = { connected: false, error: null, needsLogin: false };
    }

    if (next.discordClientId !== previous.discordClientId) {
      this.bindDiscord();
    }

    this.tick();
  }

  private beginSpotifyLogin(): string {
    if (!this.config.spotifyClientId) {
      throw new UserError('Add your Spotify Client ID and save it first.');
    }
    const start = this.auth.beginLogin(this.server.redirectUri);
    const now = this.nowEpoch();
    for (const [state, pending] of this.pendingLogins) {
      if (now - pending.createdAt > PENDING_LOGIN_TTL_MS) this.pendingLogins.delete(state);
    }
    this.pendingLogins.set(start.state, {
      verifier: start.verifier,
      redirectUri: this.server.redirectUri,
      createdAt: now,
    });
    this.log.info('Opening the Spotify authorization page.');
    return start.url;
  }

  private async completeSpotifyLogin(input: { code: string; state: string; error?: string }): Promise<void> {
    const pending = this.pendingLogins.get(input.state);
    if (!pending) {
      throw new UserError('That Spotify sign-in link expired or was already used. Go back to the dashboard and press Connect Spotify again.');
    }
    this.pendingLogins.delete(input.state);

    if (this.nowEpoch() - pending.createdAt > PENDING_LOGIN_TTL_MS) {
      throw new UserError('That Spotify sign-in link expired. Go back to the dashboard and press Connect Spotify again.');
    }
    if (input.error) {
      throw new UserError(
        input.error === 'access_denied'
          ? 'Spotify access was cancelled. Press Connect Spotify when you are ready to try again.'
          : `Spotify returned an error: ${input.error}`,
      );
    }
    if (!input.code) throw new UserError('Spotify did not send an authorization code. Press Connect Spotify and try again.');

    try {
      await this.auth.completeLogin(input.code, pending.verifier, pending.redirectUri);
    } catch (error) {
      if (error instanceof SpotifyAuthError) throw new UserError(error.message);
      throw error;
    }

    this.log.info('Spotify connected.');
    this.spotifyStatus = { connected: false, error: null, needsLogin: false };
    this.startPlayerIfReady();
  }

  private logoutSpotify(): void {
    this.auth.logout();
    this.stopPlayer();
    this.clearPlayback();
    this.pendingLogins.clear();
    this.spotifyStatus = { connected: false, error: null, needsLogin: false };
    this.log.info('Spotify disconnected.');
    this.tick();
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

  // ---------------------------------------------------------------------------
  // Spotify -> lyrics -> presence
  // ---------------------------------------------------------------------------

  private startPlayerIfReady(): void {
    this.stopPlayer();
    if (!this.auth.isLoggedIn || !this.config.spotifyClientId) return;
    this.player.start();
  }

  private stopPlayer(): void {
    this.player.stop();
  }

  private onPlayerStatus(status: SpotifyStatus): void {
    const previous = this.spotifyStatus;
    this.spotifyStatus = status;
    const changed =
      status.connected !== previous.connected ||
      status.error !== previous.error ||
      status.needsLogin !== previous.needsLogin;
    if (!changed) return;

    if (status.error) this.log.warn(`Spotify: ${status.error}`);
    else if (status.connected) this.log.info('Spotify playback polling is live.');
  }

  private onAuthLost(error: SpotifyAuthError): void {
    this.log.warn(`Spotify session ended: ${error.message}`);
    this.auth.logout();
    this.stopPlayer();
    this.clearPlayback();
    this.spotifyStatus = { connected: false, error: error.message, needsLogin: true };
  }

  private onPlayerUpdate(update: PlayerUpdate): void {
    if (update.kind !== 'track') {
      if (this.playback) {
        this.log.info(update.kind === 'ad' ? 'Advertisement playing; hiding the status.' : 'Playback stopped.');
      }
      this.playback = null;
      this.absence = update.kind;
      this.clearLyricsState();
      return;
    }

    const snapshot = update.snapshot;
    const key = trackKey(snapshot.track);

    this.playback = snapshot;
    this.absence = null;

    // Polls for the same song keep the lyrics we already have. A new song (or
    // the same song after a stop) gets a fresh lookup.
    if (this.currentLyrics?.key !== key) {
      this.log.info(`Now playing: ${snapshot.track.artist} — ${snapshot.track.title}`);
      this.beginLyricsLookup(snapshot.track);
    }
  }

  private beginLyricsLookup(track: PlaybackSnapshot['track'], isRetry = false): void {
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

  private scheduleLyricRetry(track: PlaybackSnapshot['track'], key: string): void {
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
  }

  private clearPlayback(): void {
    this.playback = null;
    this.absence = null;
    this.clearLyricsState();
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
    if (desired.kind === 'set') this.publisher.setDesired(desired.value);
  }

  private computeDesired(): DesiredUpdate {
    const nowMono = this.nowMono();
    const nowEpoch = this.nowEpoch();

    if (!this.config.discordClientId) return { kind: 'set', value: null };

    if (nowEpoch < this.testUntilEpoch) {
      return { kind: 'set', value: buildTestActivity() };
    }

    const snapshot = this.playback;
    if (!snapshot) return { kind: 'set', value: null };
    if (!snapshot.isPlaying && !this.config.showWhenPaused) return { kind: 'set', value: null };

    const track = snapshot.track;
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
    const line = display.status === 'loading' ? this.config.instrumentalText : display.line;

    const activity = buildActivity({
      track,
      isPlaying: snapshot.isPlaying,
      positionMs,
      nowEpochMs: nowEpoch,
      line,
      listenButton: this.config.listenButton,
      links: this.config.links,
      instrumentalText: this.config.instrumentalText,
    });
    return { kind: 'set', value: activity };
  }

  private getState(): DashboardState {
    const nowMono = this.nowMono();
    const nowEpoch = this.nowEpoch();
    const config: AppConfig = { ...this.config };

    let nowPlaying: DashboardState['nowPlaying'] = null;
    const snapshot = this.playback;
    if (snapshot) {
      const key = trackKey(snapshot.track);
      const positionMs = positionAt(snapshot, nowMono);
      const lyrics = this.currentLyrics?.key === key ? this.currentLyrics : null;
      const lyricPositionMs = clampPosition(positionMs - config.lyricDelayMs, snapshot.track.durationMs);
      nowPlaying = {
        track: snapshot.track,
        isPlaying: snapshot.isPlaying,
        positionMs,
        durationMs: snapshot.track.durationMs,
        lyrics: lyricDisplayFor(lyrics, snapshot.track, lyricPositionMs, config.instrumentalText),
      };
    }

    return {
      version: APP_VERSION,
      dataDir: this.store.dir,
      logPath: this.store.logPath,
      dashboardUrl: this.server.url,
      redirectUri: this.server.redirectUri,
      config,
      spotify: {
        configured: Boolean(config.spotifyClientId),
        loggedIn: this.auth.isLoggedIn,
        connected: this.spotifyStatus.connected,
        error: this.spotifyStatus.error,
        needsLogin: this.spotifyStatus.needsLogin,
      },
      discord: {
        configured: Boolean(config.discordClientId),
        connected: this.discordStatus.connected,
        user: this.discordStatus.user,
        error: this.discordStatus.error,
        rpcError: this.discordRpcError,
      },
      presence: {
        ...this.publisher.getStatus(),
        testActive: nowEpoch < this.testUntilEpoch,
      },
      absence: this.absence,
      nowPlaying,
    };
  }
}
