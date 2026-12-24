import type { Track } from './types.ts';

/** A track's identity for lyric caching: same song and length = same lyrics. */
export function trackKey(track: Track): string {
  return `${track.kind}:${track.id}:${track.durationMs}`;
}
