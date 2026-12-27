import { ARTWORK_USER_AGENT, artistMatches, deezerSearchUrl, titleMatchTier } from './artwork.ts';
import { primaryArtist } from './lyrics/lrclib.ts';
import { trackKey } from './track.ts';
import type { Track } from './types.ts';

/** Public Spotify track pages look like this; the ID is 22 base-62 characters. */
export const SPOTIFY_TRACK_URL_BASE = 'https://open.spotify.com/track/';
export const BINIMUM_API_BASE = 'https://link.binimum.org/api/v1';
export const TRACK_LINK_TIMEOUT_MS = 5000;

const SPOTIFY_TRACK_ID = /^[A-Za-z0-9]{22}$/;
const SPOTIFY_TRACK_URL = /^https:\/\/open\.spotify\.com\/track\/([A-Za-z0-9]{22})$/;

export function spotifyTrackUrl(id: string): string {
  return SPOTIFY_TRACK_ID.test(id) ? `${SPOTIFY_TRACK_URL_BASE}${id}` : '';
}

export function isSpotifyTrackUrl(url: string): boolean {
  return SPOTIFY_TRACK_URL.test(url);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

export interface DeezerTrackMatch {
  isrc: string;
  deezerId: string;
}

/**
 * Choose the Deezer result that really is the playing song. The match has to
 * pass the same strict title and artist rules as cover art; an exact title
 * beats a version-stripped one, and the closest length breaks ties.
 */
export function pickDeezerTrack(body: unknown, track: Track): DeezerTrackMatch | null {
  if (!isRecord(body) || !Array.isArray(body.data)) return null;
  const wantedTitle = text(track.title);
  const wantedArtist = primaryArtist(text(track.artist));
  if (!wantedTitle || !wantedArtist) return null;

  let best: { match: DeezerTrackMatch; tier: number; durationDiff: number } | null = null;
  for (const raw of body.data) {
    if (!isRecord(raw)) continue;
    const title = text(raw.title);
    const artist = isRecord(raw.artist) ? text(raw.artist.name) : '';
    if (!title || !artist || !artistMatches(artist, wantedArtist)) continue;

    const tier = titleMatchTier(title, wantedTitle);
    if (tier < 0) continue;

    const isrc = text(raw.isrc);
    const deezerId = typeof raw.id === 'number' && Number.isFinite(raw.id) ? String(raw.id) : text(raw.id);
    if (!isrc && !deezerId) continue;

    const seconds = typeof raw.duration === 'number' && Number.isFinite(raw.duration) && raw.duration > 0
      ? raw.duration
      : 0;
    const durationDiff = seconds > 0 && track.durationMs > 0
      ? Math.abs(seconds * 1000 - track.durationMs)
      : Number.POSITIVE_INFINITY;
    const better =
      !best ||
      tier < best.tier ||
      (tier === best.tier && durationDiff < best.durationDiff) ||
      (tier === best.tier &&
        durationDiff === best.durationDiff &&
        !best.match.isrc &&
        isrc.length > 0);
    if (better) best = { match: { isrc, deezerId }, tier, durationDiff };
  }
  return best?.match ?? null;
}

/** Read the Spotify track ID from a BiniLink resolution response. */
export function pickSpotifyTrackId(body: unknown): string {
  if (!isRecord(body)) return '';
  const id = text(body.spotify);
  return SPOTIFY_TRACK_ID.test(id) ? id : '';
}

async function readJson(response: Response, service: string): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    throw new Error(`${service} returned a response Lilt could not read.`);
  }
}

async function resolveAt(url: string, service: string, fetchImpl: typeof fetch): Promise<unknown | null> {
  let response: Response;
  try {
    response = await fetchImpl(url, {
      headers: { Accept: 'application/json', 'User-Agent': ARTWORK_USER_AGENT },
      signal: AbortSignal.timeout(TRACK_LINK_TIMEOUT_MS),
    });
  } catch {
    throw new Error(`Could not reach ${service}.`);
  }
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`${service} returned HTTP ${response.status}.`);
  return readJson(response, service);
}

async function resolveSpotifyId(match: DeezerTrackMatch, fetchImpl: typeof fetch): Promise<string> {
  let firstError: unknown = null;
  if (match.isrc) {
    try {
      const body = await resolveAt(
        `${BINIMUM_API_BASE}/isrc/${encodeURIComponent(match.isrc)}`,
        'BiniLink',
        fetchImpl,
      );
      const id = pickSpotifyTrackId(body);
      if (id) return id;
    } catch (error) {
      firstError = error;
    }
  }
  if (match.deezerId) {
    try {
      const body = await resolveAt(
        `${BINIMUM_API_BASE}/resolve/deezer/${encodeURIComponent(match.deezerId)}`,
        'BiniLink',
        fetchImpl,
      );
      const id = pickSpotifyTrackId(body);
      if (id) return id;
    } catch (error) {
      firstError ??= error;
    }
  }
  if (firstError) throw firstError;
  return '';
}

/**
 * Find the song's actual Spotify track page without an account or API key:
 * match it on Deezer first, then ask BiniLink for the Spotify ID behind that
 * Deezer track's ISRC (or Deezer ID). Resolves to '' on a clean miss; rejects
 * when a lookup failed so the caller does not remember the miss as final.
 */
export async function lookupSpotifyTrackUrl(track: Track, fetchImpl: typeof fetch = fetch): Promise<string> {
  if (track.kind !== 'track') return '';
  if (isSpotifyTrackUrl(track.url)) return track.url;

  let response: Response;
  try {
    response = await fetchImpl(deezerSearchUrl(track), {
      headers: { Accept: 'application/json', 'User-Agent': ARTWORK_USER_AGENT },
      signal: AbortSignal.timeout(TRACK_LINK_TIMEOUT_MS),
    });
  } catch {
    throw new Error('Could not reach Deezer to find the Spotify track page.');
  }
  if (!response.ok) {
    throw new Error(`Deezer returned HTTP ${response.status} while looking for the Spotify track page.`);
  }
  const body = await readJson(response, 'Deezer');
  if (isRecord(body) && isRecord(body.error)) {
    throw new Error('Deezer returned an API error while looking for the Spotify track page.');
  }

  const match = pickDeezerTrack(body, track);
  if (!match) return '';
  const id = await resolveSpotifyId(match, fetchImpl);
  return spotifyTrackUrl(id);
}

export type SpotifyLinkFailureHandler = (track: Track, error: unknown) => void;

/**
 * Finds the Spotify track page once per track and remembers it (including
 * "not found"). Failures are not remembered, so playing the song again can
 * find the page later.
 */
export class SpotifyLinkService {
  private readonly fetchImpl: typeof fetch;
  private readonly maxEntries: number;
  private readonly onFailure: SpotifyLinkFailureHandler | null;
  private readonly results = new Map<string, string>();
  private readonly inFlight = new Map<string, Promise<string>>();

  constructor(fetchImpl: typeof fetch = fetch, maxEntries = 100, onFailure?: SpotifyLinkFailureHandler) {
    this.fetchImpl = fetchImpl;
    this.maxEntries = maxEntries;
    this.onFailure = onFailure ?? null;
  }

  async get(track: Track): Promise<string> {
    if (track.kind !== 'track') return '';
    if (isSpotifyTrackUrl(track.url)) return track.url;

    const key = trackKey(track);
    const cached = this.results.get(key);
    if (cached !== undefined) {
      this.results.delete(key);
      this.results.set(key, cached);
      return cached;
    }

    const pending = this.inFlight.get(key);
    if (pending) return pending;

    const request = lookupSpotifyTrackUrl(track, this.fetchImpl)
      .then((url) => {
        this.remember(key, url);
        return url;
      })
      .catch((error: unknown) => {
        try {
          this.onFailure?.(track, error);
        } catch {
          // Diagnostics must never break the track link lookup.
        }
        return '';
      });
    this.inFlight.set(key, request);
    try {
      return await request;
    } finally {
      this.inFlight.delete(key);
    }
  }

  private remember(key: string, url: string): void {
    if (!this.results.has(key) && this.results.size >= this.maxEntries) {
      const oldest = this.results.keys().next().value;
      if (oldest !== undefined) this.results.delete(oldest);
    }
    this.results.set(key, url);
  }
}
