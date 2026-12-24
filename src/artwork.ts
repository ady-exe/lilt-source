import { cleanTitle, primaryArtist } from './lyrics/lrclib.ts';
import { trackKey } from './track.ts';
import type { Track } from './types.ts';

/** Apple's public iTunes Search API; no key or account is needed. */
export const ITUNES_SEARCH_URL = 'https://itunes.apple.com/search';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function normalize(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** "A & B" matches "A" or "B", but "A" must not match "Ariana". */
function artistMatches(candidate: string, wanted: string): boolean {
  const paddedCandidate = ` ${candidate} `;
  const paddedWanted = ` ${wanted} `;
  return paddedCandidate.includes(paddedWanted) || paddedWanted.includes(paddedCandidate);
}

function upgradeArtworkUrl(raw: string): string {
  if (!/^https:\/\//.test(raw)) return '';
  return raw.replace(/\/\d+x\d+bb\.(jpg|jpeg|png|webp)$/i, '/600x600bb.$1');
}

export function artworkSearchUrl(track: Track): string {
  const url = new URL(ITUNES_SEARCH_URL);
  url.searchParams.set('term', `${cleanTitle(track.title)} ${primaryArtist(track.artist)}`.trim());
  url.searchParams.set('media', 'music');
  url.searchParams.set('entity', 'song');
  url.searchParams.set('limit', '10');
  return url.toString();
}

/**
 * Pick cover art from iTunes results only when both the song title and the
 * artist really match, so a same-named song by someone else is never shown.
 * Returns an empty string when nothing matches.
 */
export function pickArtwork(body: unknown, track: Track): string {
  if (!isRecord(body) || !Array.isArray(body.results)) return '';
  const wantedTitle = normalize(cleanTitle(track.title));
  const wantedArtist = normalize(primaryArtist(track.artist));
  if (!wantedTitle || !wantedArtist) return '';

  for (const raw of body.results) {
    if (!isRecord(raw)) continue;
    const title = normalize(cleanTitle(text(raw.trackName)));
    const artist = normalize(text(raw.artistName));
    if (!title || !artist) continue;
    if (title !== wantedTitle || !artistMatches(artist, wantedArtist)) continue;
    const artwork = upgradeArtworkUrl(text(raw.artworkUrl100));
    if (artwork) return artwork;
  }
  return '';
}

/** Best-effort cover art lookup for the Spotify desktop app's current track. */
export async function lookupArtwork(track: Track, fetchImpl: typeof fetch = fetch): Promise<string> {
  let response: Response;
  try {
    response = await fetchImpl(artworkSearchUrl(track), {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(5000),
    });
  } catch {
    throw new Error('Could not reach the cover art lookup.');
  }
  if (!response.ok) throw new Error(`Cover art lookup returned HTTP ${response.status}.`);
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new Error('Cover art lookup returned a response Lilt could not read.');
  }
  return pickArtwork(body, track);
}

/**
 * Finds cover art once per track and remembers it (including "no art found").
 * Failures are not remembered, so playing the song again can find it later.
 */
export class ArtworkService {
  private readonly fetchImpl: typeof fetch;
  private readonly maxEntries: number;
  private readonly results = new Map<string, string>();
  private readonly inFlight = new Map<string, Promise<string>>();

  constructor(fetchImpl: typeof fetch = fetch, maxEntries = 100) {
    this.fetchImpl = fetchImpl;
    this.maxEntries = maxEntries;
  }

  async get(track: Track): Promise<string> {
    if (track.artworkUrl) return track.artworkUrl;
    if (track.kind !== 'track') return '';

    const key = trackKey(track);
    const cached = this.results.get(key);
    if (cached !== undefined) {
      this.results.delete(key);
      this.results.set(key, cached);
      return cached;
    }

    const pending = this.inFlight.get(key);
    if (pending) return pending;

    const request = lookupArtwork(track, this.fetchImpl)
      .then((url) => {
        this.remember(key, url);
        return url;
      })
      .catch(() => '');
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
