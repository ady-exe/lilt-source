import type { Log } from '../log.ts';
import type { PlaybackSnapshot, PlayerUpdate, SpotifyStatus, Track } from '../types.ts';
import { SpotifyAuthError } from './auth.ts';

export const CURRENTLY_PLAYING_URL =
  'https://api.spotify.com/v1/me/player/currently-playing?additional_types=track,episode';

/**
 * Where playback is right now. While playing we add the monotonic time since
 * the sample was taken; while paused the position stays put.
 */
export function positionAt(snapshot: PlaybackSnapshot, nowMonotonicMs: number): number {
  const elapsed = snapshot.isPlaying ? Math.max(0, nowMonotonicMs - snapshot.measuredAt) : 0;
  const position = snapshot.progressMs + elapsed;
  return Math.min(snapshot.track.durationMs, Math.max(0, position));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown, fallback = ''): string {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : fallback;
}

function pickArtwork(images: unknown): string {
  if (!Array.isArray(images)) return '';
  let best = '';
  let bestWidth = -1;
  for (const image of images) {
    if (!isRecord(image)) continue;
    const url = text(image.url);
    if (!url) continue;
    const width = typeof image.width === 'number' ? image.width : 0;
    if (width > bestWidth) {
      best = url;
      bestWidth = width;
    }
  }
  return best;
}

function pickArtist(item: Record<string, unknown>, kind: Track['kind']): string {
  if (Array.isArray(item.artists)) {
    const names = item.artists
      .map((artist) => (isRecord(artist) ? text(artist.name) : ''))
      .filter((name) => name.length > 0);
    if (names.length > 0) return names.join(', ');
  }
  const show = isRecord(item.show) ? item.show : {};
  return text(show.publisher) || text(show.name) || (kind === 'episode' ? 'Podcast' : 'Unknown artist');
}

/**
 * Turn Spotify's currently-playing JSON into the small shape the rest of
 * Lilt works with. Handles tracks, podcasts, ads and empty responses.
 */
export function parseCurrentlyPlaying(body: unknown, measuredAt: number): PlayerUpdate {
  if (!isRecord(body)) return { kind: 'nothing' };
  const type = text(body.currently_playing_type);
  if (type === 'ad') return { kind: 'ad' };

  const item = isRecord(body.item) ? body.item : null;
  if (!item) return { kind: 'nothing' };

  const kind: Track['kind'] = type === 'episode' || item.type === 'episode' ? 'episode' : 'track';
  const album = isRecord(item.album) ? item.album : {};
  const show = isRecord(item.show) ? item.show : {};
  const title = text(item.name, 'Unknown track');
  const artist = pickArtist(item, kind);
  const durationMs = Math.max(0, typeof item.duration_ms === 'number' && Number.isFinite(item.duration_ms) ? item.duration_ms : 0);
  const rawProgress = typeof body.progress_ms === 'number' && Number.isFinite(body.progress_ms) ? body.progress_ms : 0;
  const progressMs = Math.max(0, durationMs > 0 ? Math.min(durationMs, rawProgress) : rawProgress);

  const externalUrls = isRecord(item.external_urls) ? item.external_urls : {};
  const id = text(item.id) || text(item.uri) || `${title}:${artist}`;
  const fallbackUrl = kind === 'track' && text(item.id) ? `https://open.spotify.com/track/${text(item.id)}` : '';

  const track: Track = {
    id,
    kind,
    title,
    artist,
    album: text(album.name) || text(show.name),
    artworkUrl: pickArtwork(album.images) || pickArtwork(item.images),
    url: text(externalUrls.spotify) || fallbackUrl,
    durationMs,
    isLocal: item.is_local === true,
  };

  return {
    kind: 'track',
    snapshot: {
      track,
      isPlaying: body.is_playing === true,
      progressMs,
      measuredAt,
    },
  };
}

class RateLimitedError extends Error {
  readonly retryAfterMs: number;

  constructor(message: string, retryAfterMs: number) {
    super(message);
    this.name = 'RateLimitedError';
    this.retryAfterMs = retryAfterMs;
  }
}

export interface SpotifyPlayerOptions {
  /** Supplies an access token; pass true to force a refresh. */
  getToken(force: boolean): Promise<string>;
  onUpdate(update: PlayerUpdate): void;
  onStatus(status: SpotifyStatus): void;
  /** Called once when Spotify says the session is no longer usable. */
  onAuthLost(error: SpotifyAuthError): void;
  fetchImpl?: typeof fetch;
  pollMs?: number;
  log?: Log;
}

/**
 * Asks Spotify what is playing every couple of seconds. Playback in between
 * polls is extrapolated locally by positionAt(), so polling this slowly is
 * plenty for exact lyric timing.
 */
export class SpotifyPlayer {
  private readonly options: SpotifyPlayerOptions;
  private readonly fetchImpl: typeof fetch;
  private readonly pollMs: number;
  private running = false;
  private generation = 0;
  private timer: NodeJS.Timeout | null = null;
  private wake: (() => void) | null = null;

  constructor(options: SpotifyPlayerOptions) {
    this.options = options;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.pollMs = options.pollMs ?? 2000;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    const generation = ++this.generation;
    void this.loop(generation);
  }

  stop(): void {
    this.running = false;
    this.generation++;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    const wake = this.wake;
    this.wake = null;
    wake?.();
  }

  private isCurrent(generation: number): boolean {
    return this.running && generation === this.generation;
  }

  private async loop(generation: number): Promise<void> {
    while (this.isCurrent(generation)) {
      let delay = this.pollMs;
      try {
        const update = await this.pollOnce();
        if (!this.isCurrent(generation)) return;
        this.options.onUpdate(update);
        this.options.onStatus({ connected: true, error: null, needsLogin: false });
      } catch (error) {
        if (!this.isCurrent(generation)) return;

        if (error instanceof SpotifyAuthError && error.needsReauth) {
          this.options.onAuthLost(error);
          this.stop();
          return;
        }
        if (error instanceof RateLimitedError) {
          delay = error.retryAfterMs;
          this.options.onStatus({ connected: true, error: error.message, needsLogin: false });
        } else if (error instanceof SpotifyAuthError) {
          delay = 3000;
          this.options.onStatus({ connected: false, error: error.message, needsLogin: false });
        } else {
          delay = 3000;
          const message = error instanceof Error ? error.message : 'Could not reach Spotify.';
          this.options.onStatus({ connected: false, error: message, needsLogin: false });
        }
      }

      if (!this.isCurrent(generation)) return;
      await this.sleep(delay);
    }
  }

  private async pollOnce(): Promise<PlayerUpdate> {
    let attempt = await this.request(await this.options.getToken(false));

    if (attempt.response.status === 401) {
      // Access tokens can be revoked early; refresh once and try again.
      attempt = await this.request(await this.options.getToken(true));
      if (attempt.response.status === 401) {
        throw new SpotifyAuthError(
          'Spotify rejected the saved session. Press Connect Spotify to sign in again.',
          'unauthorized',
          true,
        );
      }
    }

    const { response } = attempt;
    if (response.status === 204) return { kind: 'nothing' };
    if (response.status === 429) {
      const header = response.headers.get('retry-after');
      const seconds = header ? Number.parseInt(header, 10) : Number.NaN;
      const waitSeconds = Number.isFinite(seconds) ? Math.min(60, Math.max(1, seconds)) : 5;
      throw new RateLimitedError('Spotify is rate limiting requests. Slowing down for a moment…', waitSeconds * 1000 + 250);
    }
    if (!response.ok) {
      throw new Error(`Spotify returned HTTP ${response.status}. Retrying shortly.`);
    }

    let body: unknown;
    try {
      body = await response.json();
    } catch {
      throw new Error('Spotify returned a response Lilt could not read.');
    }

    const measuredAt = (attempt.startedAt + attempt.endedAt) / 2;
    return parseCurrentlyPlaying(body, measuredAt);
  }

  private async request(token: string): Promise<{
    response: Response;
    startedAt: number;
    endedAt: number;
  }> {
    const startedAt = performance.now();
    try {
      const response = await this.fetchImpl(CURRENTLY_PLAYING_URL, {
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
        signal: AbortSignal.timeout(8000),
      });
      return { response, startedAt, endedAt: performance.now() };
    } catch {
      throw new Error('Could not reach Spotify. Check your internet connection.');
    }
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => {
      this.wake = resolve;
      this.timer = setTimeout(() => {
        this.timer = null;
        this.wake = null;
        resolve();
      }, ms);
    });
  }
}
