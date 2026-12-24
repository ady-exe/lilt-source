import type { Log } from '../log.ts';
import { trackKey } from '../track.ts';
import type { LyricsResult, Track } from '../types.ts';
import { lookupLyrics, type LookupResult, type LookupOptions } from './lrclib.ts';

export type LyricsFetcher = (track: Track) => Promise<LookupResult>;

function toResult(outcome: LookupResult): LyricsResult {
  switch (outcome.kind) {
    case 'synced':
      return { status: 'synced', lines: outcome.lines, matched: outcome.matched };
    case 'instrumental':
      return { status: 'instrumental' };
    case 'no-synced-lyrics':
      return { status: 'unavailable', reason: 'no-synced-lyrics' };
    case 'not-found':
      return { status: 'unavailable', reason: 'not-found' };
  }
}

/** Turn a track into an LRCLIB query. Kept separate so it is easy to fake in tests. */
export function lrclibFetcher(options: LookupOptions = {}): LyricsFetcher {
  return (track) =>
    lookupLyrics(
      {
        title: track.title,
        artist: track.artist,
        album: track.album,
        durationMs: track.durationMs,
      },
      options,
    );
}

/**
 * Fetches lyrics once per track and remembers them for the rest of the run.
 * Failures are not cached, so a later retry can succeed.
 */
export class LyricsService {
  private readonly fetcher: LyricsFetcher;
  private readonly log: Log;
  private readonly maxEntries: number;
  private readonly cache = new Map<string, LyricsResult>();
  private readonly inFlight = new Map<string, Promise<LyricsResult>>();

  constructor(fetcher: LyricsFetcher, log: Log, maxEntries = 100) {
    this.fetcher = fetcher;
    this.log = log;
    this.maxEntries = maxEntries;
  }

  async get(track: Track): Promise<LyricsResult> {
    const key = trackKey(track);
    const cached = this.cache.get(key);
    if (cached) {
      // Refresh its place in the LRU order.
      this.cache.delete(key);
      this.cache.set(key, cached);
      return cached;
    }

    const pending = this.inFlight.get(key);
    if (pending) return pending;

    const request = this.resolve(track, key);
    this.inFlight.set(key, request);
    try {
      return await request;
    } finally {
      this.inFlight.delete(key);
    }
  }

  private async resolve(track: Track, key: string): Promise<LyricsResult> {
    let result: LyricsResult;

    if (track.kind !== 'track') {
      result = { status: 'unavailable', reason: 'not-a-track' };
    } else {
      try {
        result = toResult(await this.fetcher(track));
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Lyrics lookup failed.';
        this.log.warn(`Lyrics lookup failed for ${track.artist} — ${track.title}: ${message}`);
        result = { status: 'error', message };
      }
    }

    // Errors are deliberately left out of the cache so they can be retried.
    if (result.status !== 'error') this.remember(key, result);
    return result;
  }

  private remember(key: string, result: LyricsResult): void {
    if (!this.cache.has(key) && this.cache.size >= this.maxEntries) {
      const oldest = this.cache.keys().next().value;
      if (oldest !== undefined) this.cache.delete(oldest);
    }
    this.cache.set(key, result);
  }
}
