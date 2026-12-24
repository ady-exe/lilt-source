import type { LyricLine } from '../types.ts';
import { APP_VERSION } from '../version.ts';
import { parseLrc } from './lrc.ts';

export const LRCLIB_BASE_URL = 'https://lrclib.net/api';
export const LRCLIB_USER_AGENT = `Lilt/${APP_VERSION} (https://github.com/ady-exe/lilt)`;

/** How far a candidate's length may be from the Spotify track before we reject it. */
export const MAX_DURATION_DIFF_MS = 10_000;

export interface LyricsQuery {
  title: string;
  artist: string;
  album: string;
  durationMs: number;
}

export type LookupResult =
  | { kind: 'synced'; lines: LyricLine[]; matched: string; id: number | null }
  | { kind: 'instrumental' }
  | { kind: 'no-synced-lyrics' }
  | { kind: 'not-found' };

export interface LookupOptions {
  fetchImpl?: typeof fetch;
  baseUrl?: string;
  userAgent?: string;
  /** Extra attempts for network errors, 429 and 5xx. Defaults to 1. */
  retries?: number;
}

interface LrclibRecord {
  id?: unknown;
  trackName?: unknown;
  artistName?: unknown;
  duration?: unknown;
  instrumental?: unknown;
  syncedLyrics?: unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asRecord(value: unknown): LrclibRecord | null {
  return isRecord(value) ? value : null;
}

function nonEmptyString(value: unknown): string {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : '';
}

/** Remove common edition/feature suffixes so the search has a better chance. */
export function cleanTitle(title: string): string {
  const cleaned = title
    .replace(
      /\s*[([][^)\]]*(?:feat\.?|ft\.?|with\s|remaster|live|mono|stereo|radio edit|single version|album version|deluxe|bonus|explicit|clean|from\s+["“])[^)\]]*[)\]]/gi,
      ' ',
    )
    .replace(
      /\s+[-–—]\s+(?:remaster(?:ed)?(?:\s+\d{4})?|live(?:\s+at\s+.*)?|radio edit|single version|album version|mono|stereo|deluxe|bonus track|feat\.?.*|ft\.?.*|with\s+.*)$/i,
      ' ',
    )
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.length > 0 ? cleaned : title.trim();
}

/** "A, B & C" becomes "A": LRCLIB's search works best with one artist. */
export function primaryArtist(artist: string): string {
  const first = artist.split(/\s*(?:,|&|\sfeat\.?\s|\sft\.?\s)\s*/i)[0] ?? '';
  return first.trim() || artist.trim();
}

function normalizeForCompare(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function titleMatches(candidateTitle: string, queryTitle: string): boolean {
  const candidate = normalizeForCompare(candidateTitle);
  const wanted = normalizeForCompare(queryTitle);
  if (!candidate || !wanted) return false;
  return candidate === wanted || candidate.includes(wanted) || wanted.includes(candidate);
}

function durationDiffMs(record: LrclibRecord, query: LyricsQuery): number {
  const seconds = typeof record.duration === 'number' && Number.isFinite(record.duration) ? record.duration : Number.NaN;
  if (!Number.isFinite(seconds) || seconds <= 0) return Number.POSITIVE_INFINITY;
  return Math.abs(seconds * 1000 - query.durationMs);
}

/**
 * Pick the synced candidate that best fits the playing track. Length has to
 * be close, the title has to match, and a matching artist breaks ties.
 */
export function pickBestSynced(records: readonly unknown[], query: LyricsQuery): LrclibRecord | null {
  const wantedTitle = normalizeForCompare(cleanTitle(query.title));
  const wantedArtist = normalizeForCompare(primaryArtist(query.artist));

  let best: LrclibRecord | null = null;
  let bestScore = Number.POSITIVE_INFINITY;

  for (const raw of records) {
    const record = asRecord(raw);
    if (!record) continue;
    const synced = nonEmptyString(record.syncedLyrics);
    if (!synced) continue;
    if (record.instrumental === true) continue;

    const diff = durationDiffMs(record, query);
    if (diff > MAX_DURATION_DIFF_MS) continue;
    if (!titleMatches(nonEmptyString(record.trackName), cleanTitle(query.title))) continue;

    const candidateArtist = normalizeForCompare(nonEmptyString(record.artistName));
    const artistMatched =
      wantedArtist.length > 0 && (candidateArtist === wantedArtist || candidateArtist.includes(wantedArtist));
    const score = diff + (artistMatched ? 0 : 3000) + (wantedTitle === normalizeForCompare(nonEmptyString(record.trackName)) ? 0 : 150);
    if (score < bestScore) {
      best = record;
      bestScore = score;
    }
  }

  return best;
}

function findInstrumental(records: readonly unknown[], query: LyricsQuery): boolean {
  return records.some((raw) => {
    const record = asRecord(raw);
    if (!record || record.instrumental !== true) return false;
    if (durationDiffMs(record, query) > MAX_DURATION_DIFF_MS) return false;
    return titleMatches(nonEmptyString(record.trackName), cleanTitle(query.title));
  });
}

function syncedResult(record: LrclibRecord, query: LyricsQuery): LookupResult | null {
  const synced = nonEmptyString(record.syncedLyrics);
  if (!synced) return null;
  const lines = parseLrc(synced);
  if (lines.length === 0) return null;
  const trackName = nonEmptyString(record.trackName) || query.title;
  const artistName = nonEmptyString(record.artistName) || query.artist;
  return {
    kind: 'synced',
    lines,
    matched: `${trackName} — ${artistName}`,
    id: typeof record.id === 'number' ? record.id : null,
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchJson(
  url: URL,
  fetchImpl: typeof fetch,
  userAgent: string,
  retries: number,
): Promise<{ status: number; data: unknown }> {
  for (let attempt = 0; ; attempt++) {
    let response: Response;
    try {
      response = await fetchImpl(url, {
        headers: { 'User-Agent': userAgent, Accept: 'application/json' },
        signal: AbortSignal.timeout(8000),
      });
    } catch {
      if (attempt < retries) {
        await sleep(750 * (attempt + 1));
        continue;
      }
      throw new Error('Could not reach LRCLIB. Check your internet connection.');
    }

    if (response.status === 200) {
      try {
        return { status: 200, data: await response.json() };
      } catch {
        if (attempt < retries) {
          await sleep(600);
          continue;
        }
        throw new Error('LRCLIB returned a response Lilt could not read.');
      }
    }
    if (response.status === 404) return { status: 404, data: null };
    if ((response.status === 429 || response.status >= 500) && attempt < retries) {
      await sleep(response.status === 429 ? 1200 : 700 * (attempt + 1));
      continue;
    }
    if (response.status === 429) throw new Error('LRCLIB is rate limiting requests. Try again in a moment.');
    throw new Error(`LRCLIB returned HTTP ${response.status}.`);
  }
}

/**
 * Find synced lyrics for a track on LRCLIB: an exact lookup first, then a
 * search with a cleaned-up title and artist. Throws on network/HTTP errors;
 * returns a "not-found"/"no-synced-lyrics" result when LRCLIB simply has
 * nothing suitable.
 */
export async function lookupLyrics(query: LyricsQuery, options: LookupOptions = {}): Promise<LookupResult> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const baseUrl = (options.baseUrl ?? LRCLIB_BASE_URL).replace(/\/+$/, '');
  const userAgent = options.userAgent ?? LRCLIB_USER_AGENT;
  const retries = options.retries ?? 1;

  // 1. Exact lookup with the metadata Spotify gave us.
  const exactUrl = new URL(`${baseUrl}/get`);
  exactUrl.searchParams.set('artist_name', query.artist);
  exactUrl.searchParams.set('track_name', query.title);
  if (query.album) exactUrl.searchParams.set('album_name', query.album);
  if (query.durationMs > 0) exactUrl.searchParams.set('duration', String(Math.round(query.durationMs / 1000)));

  const exact = await fetchJson(exactUrl, fetchImpl, userAgent, retries);
  const exactRecord = exact.status === 200 ? asRecord(exact.data) : null;
  if (exactRecord) {
    if (exactRecord.instrumental === true) return { kind: 'instrumental' };
    const result = syncedResult(exactRecord, query);
    if (result) return result;
  }

  // 2. Search, using a tidied title and the first artist.
  const title = cleanTitle(query.title);
  const artist = primaryArtist(query.artist);
  const searchUrl = new URL(`${baseUrl}/search`);
  searchUrl.searchParams.set('track_name', title);
  searchUrl.searchParams.set('artist_name', artist);

  const search = await fetchJson(searchUrl, fetchImpl, userAgent, retries);
  let records = search.status === 200 && Array.isArray(search.data) ? search.data : [];
  let best = pickBestSynced(records, query);

  // 3. If that found nothing at all, try one broader free-text search.
  if (!best && records.length === 0) {
    const broadUrl = new URL(`${baseUrl}/search`);
    broadUrl.searchParams.set('q', `${title} ${artist}`.trim());
    const broad = await fetchJson(broadUrl, fetchImpl, userAgent, retries);
    if (broad.status === 200 && Array.isArray(broad.data)) {
      records = broad.data;
      best = pickBestSynced(records, query);
    }
  }

  if (best) {
    const result = syncedResult(best, query);
    if (result) return result;
  }
  if (findInstrumental(records, query)) return { kind: 'instrumental' };
  if (records.length > 0) return { kind: 'no-synced-lyrics' };
  return { kind: 'not-found' };
}
