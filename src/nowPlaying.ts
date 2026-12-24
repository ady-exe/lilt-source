import { LOADING_LYRICS_TEXT, NO_LYRICS_TEXT } from './config.ts';
import { findActiveLine } from './lyrics/lrc.ts';
import { trackKey } from './track.ts';
import type { CurrentLyrics, PlaybackSnapshot, Track } from './types.ts';

export interface LyricDisplay {
  status: 'loading' | 'synced' | 'instrumental' | 'unavailable' | 'error';
  /** The single line shown in the activity and in the dashboard. */
  line: string;
  /** Extra context for the dashboard footnote. */
  detail: string;
}

export function clampPosition(positionMs: number, durationMs: number): number {
  const upper = durationMs > 0 ? durationMs : Number.MAX_SAFE_INTEGER;
  return Math.min(upper, Math.max(0, positionMs));
}

/**
 * Where playback is right now. While playing we add the monotonic time since
 * the sample was taken; while paused the position stays put.
 */
export function positionAt(snapshot: PlaybackSnapshot, nowMonotonicMs: number): number {
  const elapsed = snapshot.isPlaying ? Math.max(0, nowMonotonicMs - snapshot.measuredAt) : 0;
  const position = snapshot.progressMs + elapsed;
  return Math.min(snapshot.track.durationMs, Math.max(0, position));
}

/**
 * Work out what the lyric line should be for a track at a given playback
 * position. This is the one place that knows how a lyric result maps to the
 * text on screen.
 */
export function lyricDisplayFor(
  lyrics: CurrentLyrics | null,
  track: Track,
  lyricPositionMs: number,
  instrumentalText: string,
): LyricDisplay {
  if (!lyrics || lyrics.key !== trackKey(track)) {
    return { status: 'loading', line: LOADING_LYRICS_TEXT, detail: 'Looking up lyrics…' };
  }

  switch (lyrics.status) {
    case 'loading':
      return { status: 'loading', line: LOADING_LYRICS_TEXT, detail: 'Looking up lyrics on LRCLIB…' };

    case 'synced': {
      const active = findActiveLine(lyrics.lines, clampPosition(lyricPositionMs, track.durationMs));
      const line = active && active.text.trim().length > 0 ? active.text.trim() : instrumentalText;
      return { status: 'synced', line, detail: lyrics.matched };
    }

    case 'instrumental':
      return { status: 'instrumental', line: instrumentalText, detail: 'Instrumental track' };

    case 'unavailable': {
      const detail =
        lyrics.reason === 'no-synced-lyrics'
          ? 'LRCLIB has no synced lyrics for this track'
          : lyrics.reason === 'not-a-track'
            ? 'Lyrics are only available for music tracks'
            : 'No lyrics found on LRCLIB';
      return { status: 'unavailable', line: NO_LYRICS_TEXT, detail };
    }

    case 'error':
      return { status: 'error', line: NO_LYRICS_TEXT, detail: lyrics.message };
  }
}
