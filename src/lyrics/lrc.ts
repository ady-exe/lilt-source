import type { LyricLine } from '../types.ts';

const TIMESTAMP = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
const WORD_TIMESTAMP = /<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>/g;
const OFFSET_TAG = /^\[offset:\s*([+-]?\d+)\s*\]$/i;

/**
 * Parse an LRC lyric sheet into timed lines.
 *
 * Handles [mm:ss], [mm:ss.xx], [mm:ss.xxx], several timestamps on one line,
 * enhanced-LRC word tags, and the overall [offset:ms] tag. Lines with no
 * words are kept so explicit instrumental breaks stay in the timeline.
 */
export function parseLrc(source: string): LyricLine[] {
  const timed: Array<{ timeMs: number; text: string; order: number }> = [];
  let offsetMs = 0;
  let order = 0;

  for (const rawLine of source.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;

    const offsetMatch = OFFSET_TAG.exec(line);
    if (offsetMatch) {
      const value = Number.parseInt(offsetMatch[1] ?? '0', 10);
      if (Number.isFinite(value)) offsetMs = value;
      continue;
    }

    const stamps = [...line.matchAll(TIMESTAMP)];
    if (stamps.length === 0) continue;

    const text = line
      .replace(TIMESTAMP, ' ')
      .replace(WORD_TIMESTAMP, '')
      .replace(/\s+/g, ' ')
      .trim();

    for (const stamp of stamps) {
      const minutes = Number.parseInt(stamp[1] ?? '0', 10);
      const seconds = Number.parseInt(stamp[2] ?? '0', 10);
      const fraction = stamp[3] ?? '';
      // ".5" = 500 ms, ".50" = 500 ms, ".500" = 500 ms, ".05" = 50 ms.
      const millis = fraction ? Number.parseInt(fraction.padEnd(3, '0'), 10) : 0;
      const timeMs = Math.max(0, minutes * 60_000 + seconds * 1000 + millis - offsetMs);
      timed.push({ timeMs, text, order: order++ });
    }
  }

  timed.sort((a, b) => a.timeMs - b.timeMs || a.order - b.order);
  return timed.map(({ timeMs, text }) => ({ timeMs, text }));
}

/**
 * The line that is active at a playback position: the last line whose start
 * time has passed. Returns null before the first line.
 */
export function findActiveLine(lines: readonly LyricLine[], positionMs: number): LyricLine | null {
  let low = 0;
  let high = lines.length - 1;
  let found = -1;

  while (low <= high) {
    const middle = (low + high) >> 1;
    const line = lines[middle];
    if (!line) break;
    if (line.timeMs <= positionMs) {
      found = middle;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }

  return found === -1 ? null : (lines[found] ?? null);
}
