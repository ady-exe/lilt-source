import { cleanTitle, primaryArtist } from './lyrics/lrclib.ts';
import { trackKey } from './track.ts';
import type { Track } from './types.ts';
import { APP_VERSION } from './version.ts';

/** Deezer's public search API; no key or account is needed. */
export const DEEZER_SEARCH_URL = 'https://api.deezer.com/search';
/** Apple's public iTunes Search API; no key or account is needed. */
export const ITUNES_SEARCH_URL = 'https://itunes.apple.com/search';

export const ARTWORK_USER_AGENT = `Lilt/${APP_VERSION} (https://github.com/ady-exe/lilt)`;
export const ARTWORK_TIMEOUT_MS = 5000;

const VERSION_KEYWORDS =
  /\b(?:remix(?:ed)?|mix|sped\s*up|speed\s*up|slowed(?:\s*\+\s*reverb)?|reverb|nightcore|acoustic|instrumental|karaoke|demo|edit|version|remaster(?:ed)?|live|mono|stereo|radio|extended|club|soundtrack|original\s+motion\s+picture|deluxe|bonus|explicit|clean|single|album|feat\.?|ft\.?)\b|\bfrom\s+/i;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/** Lowercase, strip accents, punctuation and apostrophes but keep any script's letters and numbers. */
function normalize(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/['’`´]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function compact(value: string): string {
  return normalize(value).replace(/\s+/g, '');
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * A censored title like "Rich N*gga Sh*t" becomes a pattern matching the
 * uncensored title too. A pattern needs a few real letters so "S***" can
 * never match every song starting with S.
 */
function wildcardPattern(raw: string): RegExp | null {
  if (!raw.includes('*')) return null;
  const parts: string[] = [];
  let letters = 0;
  for (const token of raw.split(/(\*+)/)) {
    if (!token) continue;
    if (/^\*+$/.test(token)) {
      parts.push(`.{0,${Math.min(token.length + 2, 8)}}`);
    } else {
      const piece = compact(token);
      letters += piece.length;
      parts.push(escapeRegex(piece));
    }
  }
  if (letters < 3) return null;
  return new RegExp(`^${parts.join('')}$`, 'u');
}

function titleMatchesRaw(candidate: string, wanted: string): boolean {
  const candidateCompact = compact(candidate);
  const wantedCompact = compact(wanted);
  if (!candidateCompact || !wantedCompact) return false;

  const candidatePattern = wildcardPattern(candidate);
  const wantedPattern = wildcardPattern(wanted);
  if (!candidatePattern && !wantedPattern) return candidateCompact === wantedCompact;
  if (wantedPattern && !wantedPattern.test(candidateCompact)) return false;
  if (candidatePattern && !candidatePattern.test(wantedCompact)) return false;
  return true;
}

function stripOneVersionSuffix(value: string): string {
  const bracket = value.match(/\s*[([][^()[\]{}]*[)\]]\s*$/);
  if (bracket && bracket.index !== undefined && bracket.index > 0 && VERSION_KEYWORDS.test(bracket[0])) {
    const head = value.slice(0, bracket.index).trim();
    if (head) return head;
  }
  const dash = value.match(/\s+[-–—]\s+(.+)$/);
  if (dash && dash.index !== undefined && dash.index > 0 && VERSION_KEYWORDS.test(dash[1] ?? '')) {
    const head = value.slice(0, dash.index).trim();
    if (head) return head;
  }
  return value;
}

/** Remove trailing edition/remix/sped-up/from-the-film style tags for the looser title pass. */
function baseTitle(cleaned: string): string {
  let current = cleaned;
  for (let i = 0; i < 8; i++) {
    const next = stripOneVersionSuffix(current);
    if (next === current) break;
    current = next;
  }
  return current;
}

/**
 * 0 = exact cleaned title (including censored wildcard matches),
 * 1 = same base title after removing a version tag,
 * -1 = no match.
 */
export function titleMatchTier(candidateTitle: string, wantedTitle: string): number {
  const candidateExact = cleanTitle(candidateTitle);
  const wantedExact = cleanTitle(wantedTitle);
  if (titleMatchesRaw(candidateExact, wantedExact)) return 0;

  const candidateBase = baseTitle(candidateExact);
  const wantedBase = baseTitle(wantedExact);
  if (candidateBase === candidateExact && wantedBase === wantedExact) return -1;
  return titleMatchesRaw(candidateBase, wantedBase) ? 1 : -1;
}

/** "A & B" matches "A" or "B", but "A" must not match "Ariana". */
export function artistMatches(candidateRaw: string, wantedRaw: string): boolean {
  const candidate = normalize(candidateRaw);
  const wanted = normalize(wantedRaw);
  if (!candidate || !wanted) return false;
  if (compact(candidate) === compact(wanted)) return true;
  const paddedCandidate = ` ${candidate} `;
  const paddedWanted = ` ${wanted} `;
  return paddedCandidate.includes(paddedWanted) || paddedWanted.includes(paddedCandidate);
}

function isHttps(raw: string): boolean {
  return /^https:\/\/[^\s]+$/i.test(raw);
}

function upgradeArtworkUrl(raw: string): string {
  if (!isHttps(raw)) return '';
  return raw.replace(/\/\d+x\d+bb\.(jpg|jpeg|png|webp)$/i, '/600x600bb.$1');
}

function itunesArtwork(raw: Record<string, unknown>): string {
  for (const key of ['artworkUrl100', 'artworkUrl60', 'artworkUrl30']) {
    const artwork = upgradeArtworkUrl(text(raw[key]));
    if (artwork) return artwork;
  }
  return '';
}

function deezerArtwork(raw: Record<string, unknown>): string {
  const album = isRecord(raw.album) ? raw.album : null;
  if (!album) return '';
  for (const key of ['cover_xl', 'cover_big', 'cover_medium', 'cover_small', 'cover']) {
    const artwork = text(album[key]);
    if (isHttps(artwork)) return artwork;
  }
  return '';
}

interface ArtworkCandidate {
  title: string;
  artist: string;
  artwork: string;
}

function pickFromCandidates(candidates: readonly ArtworkCandidate[], track: Track): string {
  const wantedTitle = text(track.title);
  const wantedArtist = primaryArtist(track.artist);
  if (!wantedTitle || !wantedArtist) return '';

  let fallback = '';
  for (const candidate of candidates) {
    if (!candidate.title || !candidate.artist || !candidate.artwork) continue;
    if (!artistMatches(candidate.artist, wantedArtist)) continue;
    const tier = titleMatchTier(candidate.title, wantedTitle);
    if (tier === 0) return candidate.artwork;
    if (tier === 1 && !fallback) fallback = candidate.artwork;
  }
  return fallback;
}

export function deezerSearchUrl(track: Track): string {
  const url = new URL(DEEZER_SEARCH_URL);
  url.searchParams.set('q', `${cleanTitle(track.title)} ${primaryArtist(track.artist)}`.trim());
  url.searchParams.set('limit', '25');
  return url.toString();
}

export function artworkSearchUrl(track: Track): string {
  const url = new URL(ITUNES_SEARCH_URL);
  url.searchParams.set('term', `${cleanTitle(track.title)} ${primaryArtist(track.artist)}`.trim());
  url.searchParams.set('media', 'music');
  url.searchParams.set('entity', 'song');
  url.searchParams.set('limit', '25');
  return url.toString();
}

/** Pick cover art from Deezer search results using the same confident title + artist rules. */
export function pickDeezerArtwork(body: unknown, track: Track): string {
  if (!isRecord(body) || !Array.isArray(body.data)) return '';
  const candidates: ArtworkCandidate[] = [];
  for (const raw of body.data) {
    if (!isRecord(raw)) continue;
    const artist = isRecord(raw.artist) ? text(raw.artist.name) : '';
    candidates.push({ title: text(raw.title), artist, artwork: deezerArtwork(raw) });
  }
  return pickFromCandidates(candidates, track);
}

/**
 * Pick cover art from iTunes results only when both the song title and the
 * artist really match, so a same-named song by someone else is never shown.
 * Returns an empty string when nothing matches.
 */
export function pickArtwork(body: unknown, track: Track): string {
  if (!isRecord(body) || !Array.isArray(body.results)) return '';
  const candidates: ArtworkCandidate[] = [];
  for (const raw of body.results) {
    if (!isRecord(raw)) continue;
    candidates.push({
      title: text(raw.trackName),
      artist: text(raw.artistName),
      artwork: itunesArtwork(raw),
    });
  }
  return pickFromCandidates(candidates, track);
}

interface ArtworkProvider {
  readonly name: string;
  searchUrl(track: Track): string;
  pick(body: unknown, track: Track): string;
  isErrorBody(body: unknown): boolean;
}

const ARTWORK_PROVIDERS: readonly ArtworkProvider[] = [
  {
    name: 'Deezer',
    searchUrl: deezerSearchUrl,
    pick: pickDeezerArtwork,
    isErrorBody: (body) => isRecord(body) && isRecord(body.error),
  },
  {
    name: 'iTunes',
    searchUrl: artworkSearchUrl,
    pick: pickArtwork,
    isErrorBody: (body) => isRecord(body) && isRecord(body.error),
  },
];

async function lookupProvider(
  provider: ArtworkProvider,
  track: Track,
  fetchImpl: typeof fetch,
): Promise<string> {
  let response: Response;
  try {
    response = await fetchImpl(provider.searchUrl(track), {
      headers: { Accept: 'application/json', 'User-Agent': ARTWORK_USER_AGENT },
      signal: AbortSignal.timeout(ARTWORK_TIMEOUT_MS),
    });
  } catch {
    throw new Error(`Could not reach the cover art lookup (${provider.name}).`);
  }
  if (!response.ok) {
    throw new Error(`Cover art lookup (${provider.name}) returned HTTP ${response.status}.`);
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new Error(`Cover art lookup (${provider.name}) returned a response Lilt could not read.`);
  }
  if (provider.isErrorBody(body)) {
    throw new Error(`Cover art lookup (${provider.name}) returned an API error.`);
  }
  return provider.pick(body, track);
}

/**
 * Best-effort cover art lookup for the Spotify desktop app's current track.
 * Deezer is tried first, then iTunes. A valid no-match from every provider
 * resolves to '', but any provider failure rejects so the miss is not cached
 * while a lookup service was simply unreachable or rate-limiting.
 */
export async function lookupArtwork(track: Track, fetchImpl: typeof fetch = fetch): Promise<string> {
  let firstError: unknown = null;
  for (const provider of ARTWORK_PROVIDERS) {
    try {
      const artwork = await lookupProvider(provider, track, fetchImpl);
      if (artwork) return artwork;
    } catch (error) {
      firstError ??= error;
    }
  }
  if (firstError) throw firstError;
  return '';
}

export type ArtworkFailureHandler = (track: Track, error: unknown) => void;

/**
 * Finds cover art once per track and remembers it (including "no art found").
 * Failures are not remembered, so playing the song again can find it later.
 */
export class ArtworkService {
  private readonly fetchImpl: typeof fetch;
  private readonly maxEntries: number;
  private readonly onFailure: ArtworkFailureHandler | null;
  private readonly results = new Map<string, string>();
  private readonly inFlight = new Map<string, Promise<string>>();

  constructor(fetchImpl: typeof fetch = fetch, maxEntries = 100, onFailure?: ArtworkFailureHandler) {
    this.fetchImpl = fetchImpl;
    this.maxEntries = maxEntries;
    this.onFailure = onFailure ?? null;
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
      .catch((error: unknown) => {
        try {
          this.onFailure?.(track, error);
        } catch {
          // Diagnostics and retries must never break the artwork lookup.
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
