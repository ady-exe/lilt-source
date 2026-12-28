import type { LyricLine } from '../types.ts';
import { MAX_TEXT, truncate } from './activity.ts';
import {
  DEFAULT_MAX_UPDATES,
  DEFAULT_MIN_INTERVAL_MS,
  DEFAULT_WINDOW_MS,
  earliestAllowedSendAt,
} from './publisher.ts';

/** One stretch of the lyric timeline with a single text on Discord. */
export interface LyricUnit {
  /** Lyric-timeline start and end in milliseconds. */
  startMs: number;
  endMs: number;
  /** Tidy, non-empty text shown while this unit is active. */
  text: string;
  /** True when the unit shows the instrumental text (intro, break, tail or instrumental track). */
  instrumental: boolean;
}

export interface PlanOptions {
  maxUpdates: number;
  windowMs: number;
  minIntervalMs: number;
  maxText: number;
  /** Lines grouped into one block start at most this far apart, in ms. */
  maxSpanMs: number;
  /** How far ahead of the first planned update the grouper looks, in ms. */
  horizonMs: number;
  /** Safety caps for very dense lyric sheets. */
  maxUnits: number;
  maxBlockUnits: number;
  beamWidth: number;
}

export const DEFAULT_PLAN_OPTIONS: PlanOptions = {
  maxUpdates: DEFAULT_MAX_UPDATES,
  windowMs: DEFAULT_WINDOW_MS,
  minIntervalMs: DEFAULT_MIN_INTERVAL_MS,
  maxText: MAX_TEXT,
  maxSpanMs: DEFAULT_MIN_INTERVAL_MS,
  horizonMs: DEFAULT_WINDOW_MS + 5_000,
  maxUnits: 64,
  maxBlockUnits: 16,
  beamWidth: 64,
};

export interface BlockChoice {
  /** Index of the first unit in the chosen block. */
  startIndex: number;
  /** Index of the last unit in the chosen block. */
  endIndex: number;
  /** Text for the Discord state, already within the length limit. */
  text: string;
  /** Epoch ms when the block should go out (the first allowed slot). */
  sendAtEpochMs: number;
  /** Epoch ms of the unit that starts the following block, if any. */
  nextAtEpochMs: number | null;
}

function tidy(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

const SENTENCE_END = /[.!?…;:,]$/;

/**
 * Join two lyric lines for a shared status. A line that already ends in
 * punctuation gets a space; anything else is treated as a list item.
 */
export function joinLyricText(left: string, right: string): string {
  return left + (SENTENCE_END.test(left) ? ' ' : ', ') + right;
}

/**
 * Turn synced lyric lines into consecutive display units covering the whole
 * track. Blank lines (instrumental breaks), the intro before the first line and
 * the tail after the last line all display the instrumental text. Units that
 * show the instrumental text are flagged so the planner never joins them to a
 * lyric line. Neighbouring units with the same text and kind are merged because
 * showing them needs no update.
 */
export function buildLyricUnits(
  lines: readonly LyricLine[],
  durationMs: number,
  instrumentalText: string,
): LyricUnit[] {
  const fallback = tidy(instrumentalText) || '♪ ♪';
  const trackEnd = durationMs > 0 ? durationMs : Number.POSITIVE_INFINITY;
  const sorted = [...lines].sort((a, b) => a.timeMs - b.timeMs);
  const units: LyricUnit[] = [];

  const push = (startMs: number, endMs: number, text: string, instrumental: boolean): void => {
    if (endMs <= startMs) return;
    const previous = units.at(-1);
    if (previous && previous.text === text && previous.instrumental === instrumental && previous.endMs === startMs) {
      previous.endMs = endMs;
      return;
    }
    units.push({ startMs, endMs, text, instrumental });
  };

  const firstTime = Math.max(0, sorted[0]?.timeMs ?? 0);
  if (firstTime > 0) push(0, Math.min(firstTime, trackEnd), fallback, true);

  for (let index = 0; index < sorted.length; index++) {
    const line = sorted[index];
    if (!line) continue;
    const start = Math.max(0, line.timeMs);
    if (start >= trackEnd) break;
    const next = sorted[index + 1]?.timeMs;
    const end = next === undefined ? trackEnd : Math.min(Math.max(0, next), trackEnd);
    const text = tidy(line.text);
    const instrumental = text.length === 0 || text === fallback;
    push(start, Math.min(end, trackEnd), text || fallback, instrumental);
  }

  if (units.length === 0) push(0, trackEnd, fallback, true);
  return units;
}

/** The unit active at a lyric position: the last one that has started. */
export function findLyricUnitIndex(units: readonly LyricUnit[], positionMs: number): number {
  let low = 0;
  let high = units.length - 1;
  let found = 0;

  while (low <= high) {
    const middle = (low + high) >> 1;
    const unit = units[middle];
    if (!unit) break;
    if (unit.startMs <= positionMs) {
      found = middle;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }

  return found;
}

/** Earliest epoch time at or after `nowEpochMs` when Discord accepts an update. */
export function earliestSendAt(
  history: readonly number[],
  nowEpochMs: number,
  maxUpdates: number = DEFAULT_MAX_UPDATES,
  windowMs: number = DEFAULT_WINDOW_MS,
  minIntervalMs: number = DEFAULT_MIN_INTERVAL_MS,
): number {
  return earliestAllowedSendAt(history, nowEpochMs, maxUpdates, windowMs, minIntervalMs);
}

/** Would Discord accept a send at `at` given the sends before it? */
function canSend(
  sends: readonly number[],
  at: number,
  maxUpdates: number,
  windowMs: number,
  minIntervalMs: number,
): boolean {
  const last = sends[sends.length - 1];
  if (last !== undefined && at - last < minIntervalMs) return false;
  if (sends.length < maxUpdates) return true;
  const blocking = sends[sends.length - maxUpdates];
  return blocking === undefined || at - blocking >= windowMs;
}

interface BlockOption {
  /** Local index of the last unit in the block. */
  endIndex: number;
  text: string;
  /** Sum of how early each line after the first is revealed, in ms. */
  leadMs: number;
}

interface SearchState {
  /** The most recent sends (planned and real) before the next block. */
  sends: number[];
  /** Total lead time so far. */
  cost: number;
  /** Local end index of the first block in this plan. */
  firstEnd: number;
}

function appendSend(sends: readonly number[], at: number, maxUpdates: number): number[] {
  return [...sends, at].slice(-maxUpdates);
}

/**
 * Whether state `a` is at least as good as `b` in every respect: no costlier,
 * and every send is as old or older, so it never imposes a stricter limit.
 */
function dominates(a: SearchState, b: SearchState, maxUpdates: number): boolean {
  if (a.cost > b.cost) return false;
  const offsetA = maxUpdates - a.sends.length;
  const offsetB = maxUpdates - b.sends.length;
  for (let index = 0; index < maxUpdates; index++) {
    const aIndex = index - offsetA;
    const bIndex = index - offsetB;
    const aValue = aIndex < 0 ? Number.NEGATIVE_INFINITY : (a.sends[aIndex] ?? Number.NEGATIVE_INFINITY);
    const bValue = bIndex < 0 ? Number.NEGATIVE_INFINITY : (b.sends[bIndex] ?? Number.NEGATIVE_INFINITY);
    if (aValue > bValue) return false;
  }
  return true;
}

function preferState(candidate: SearchState, current: SearchState): boolean {
  return candidate.cost < current.cost || (candidate.cost === current.cost && candidate.firstEnd < current.firstEnd);
}

/** Deduplicate and thin one layer of the search to `beamWidth` useful states. */
function pruneStates(states: SearchState[], beamWidth: number, maxUpdates: number): SearchState[] {
  if (states.length <= 1) return states;

  const unique = new Map<string, SearchState>();
  for (const state of states) {
    const key = state.sends.join(',');
    const existing = unique.get(key);
    if (!existing || preferState(state, existing)) unique.set(key, state);
  }

  const sorted = [...unique.values()].sort((a, b) => a.cost - b.cost || a.firstEnd - b.firstEnd);
  const kept: SearchState[] = [];
  for (const state of sorted) {
    if (kept.length >= beamWidth) break;
    if (kept.some((other) => dominates(other, state, maxUpdates))) continue;
    kept.push(state);
  }
  return kept;
}

interface FallbackChoice {
  next: number;
  state: SearchState;
}

function preferFallback(next: number, state: SearchState, current: FallbackChoice | null): boolean {
  if (!current) return true;
  if (next !== current.next) return next > current.next;
  return preferState(state, current.state);
}

/**
 * Plan the next Discord lyric update.
 *
 * Discord accepts only a handful of updates per 20 seconds, spaced at least
 * four seconds apart, while a fast verse can have several lines per second.
 * Showing one line at a time is always the cheapest option, so the planner
 * looks ahead over the next window and chooses a partition of the upcoming
 * lines into blocks such that every block boundary falls on a free update
 * slot. Lines inside a block share one status ("line a, line b, …"), limited
 * to Discord's 128-character field limit (`MAX_TEXT`) and to lines that start
 * within one update gap of each other, so a line is never shown
 * far ahead of its time. The search minimises how early future lines are
 * revealed, which keeps slow songs line-by-line and packs lines only where
 * the update budget requires it. The first block of that plan is returned;
 * the caller re-plans once that block has played out.
 */
export function planLyricBlock(
  units: readonly LyricUnit[],
  positionMs: number,
  nowEpochMs: number,
  history: readonly number[],
  options: Partial<PlanOptions> = {},
  playing = true,
): BlockChoice | null {
  const firstUnit = units[0];
  if (!firstUnit) return null;
  const config: PlanOptions = { ...DEFAULT_PLAN_OPTIONS, ...options };
  const {
    maxUpdates,
    windowMs,
    minIntervalMs,
    maxText,
    maxSpanMs,
    horizonMs,
    maxUnits,
    maxBlockUnits,
    beamWidth,
  } = config;

  // If Discord cannot take an update yet, the first send can only happen when
  // the next slot opens. While playing, by then playback has moved on, so plan
  // from wherever the lyrics will be at that moment; a paused position stays put.
  const sendAt = earliestSendAt(history, nowEpochMs, maxUpdates, windowMs, minIntervalMs);
  const waitMs = playing ? Math.max(0, sendAt - nowEpochMs) : 0;
  const planPosMs = positionMs + waitMs;
  const firstIndex = findLyricUnitIndex(units, planPosMs);

  let lastIndex = firstIndex;
  while (lastIndex + 1 < units.length) {
    const next = units[lastIndex + 1];
    if (!next) break;
    if (next.startMs - planPosMs > horizonMs) break;
    if (lastIndex - firstIndex + 1 >= maxUnits) break;
    lastIndex++;
  }

  const count = lastIndex - firstIndex + 1;
  const offsets: number[] = [];
  for (let local = 0; local < count; local++) {
    const unit = units[firstIndex + local];
    offsets.push(Math.max(0, (unit?.startMs ?? planPosMs) - planPosMs));
  }

  // Every block that could start at each local index, up to the text limit.
  // Instrumental units always stand alone: they are never joined to a lyric
  // before or after them, so the instrumental text cannot leak into a lyric.
  const choices: BlockOption[][] = [];
  for (let start = 0; start < count; start++) {
    const optionsAt: BlockOption[] = [];
    const first = units[firstIndex + start];
    if (!first) {
      choices.push(optionsAt);
      continue;
    }
    let text = truncate(first.text, maxText);
    let leadMs = 0;
    optionsAt.push({ endIndex: start, text, leadMs });

    if (!first.instrumental) {
      const stop = Math.min(count, start + maxBlockUnits);
      for (let end = start + 1; end < stop; end++) {
        const unit = units[firstIndex + end];
        if (!unit || unit.instrumental) break;
        if ((offsets[end] ?? 0) - (offsets[start] ?? 0) > maxSpanMs) break;
        const candidate = joinLyricText(text, truncate(unit.text, maxText));
        if (Array.from(candidate).length > maxText) break;
        leadMs += (offsets[end] ?? 0) - (offsets[start] ?? 0);
        text = candidate;
        optionsAt.push({ endIndex: end, text, leadMs });
      }
    }
    choices.push(optionsAt);
  }

  const initialSends = history
    .filter((sent) => sent <= sendAt && sendAt - sent < windowMs)
    .sort((a, b) => a - b)
    .slice(-maxUpdates);

  // States are grouped by the local index of the next unit they must cover.
  // The extra bucket at `count` holds plans that covered the whole horizon.
  const buckets: SearchState[][] = Array.from({ length: count + 1 }, () => []);
  buckets[0]?.push({ sends: initialSends, cost: 0, firstEnd: -1 });

  let bestComplete: SearchState | null = null;
  let bestFallback: FallbackChoice | null = null;

  for (let start = 0; start < count; start++) {
    const states = pruneStates(buckets[start] ?? [], beamWidth, maxUpdates);
    buckets[start] = states;
    const sendAtHere = sendAt + (offsets[start] ?? 0);

    for (const state of states) {
      const sends = appendSend(state.sends, sendAtHere, maxUpdates);
      for (const option of choices[start] ?? []) {
        const nextState: SearchState = {
          sends,
          cost: state.cost + option.leadMs,
          firstEnd: start === 0 ? option.endIndex : state.firstEnd,
        };
        const next = option.endIndex + 1;

        if (next >= count) {
          if (!bestComplete || preferState(nextState, bestComplete)) bestComplete = nextState;
          continue;
        }

        const nextAt = sendAt + (offsets[next] ?? 0);
        if (canSend(sends, nextAt, maxUpdates, windowMs, minIntervalMs)) {
          buckets[next]?.push(nextState);
        } else if (preferFallback(next, nextState, bestFallback)) {
          bestFallback = { next, state: nextState };
        }
      }
    }
  }

  const chosen: SearchState | null = bestComplete ?? bestFallback?.state ?? null;
  const firstOptions = choices[0] ?? [];
  const fallbackOption: BlockOption = { endIndex: 0, text: firstUnit.text, leadMs: 0 };
  const firstChoice =
    (chosen ? firstOptions.find((option) => option.endIndex === chosen.firstEnd) : undefined) ??
    firstOptions[0] ??
    fallbackOption;

  const endIndex = firstIndex + firstChoice.endIndex;
  const following = units[endIndex + 1];
  return {
    startIndex: firstIndex,
    endIndex,
    text: firstChoice.text,
    sendAtEpochMs: sendAt,
    nextAtEpochMs: following
      ? sendAt + Math.max(0, following.startMs - planPosMs)
      : null,
  };
}

interface CachedBlock {
  createdAtIndex: number;
  startIndex: number;
  endIndex: number;
  text: string;
}

interface CachedUnits {
  lines: readonly LyricLine[];
  durationMs: number;
  instrumentalText: string;
  units: LyricUnit[];
}

/**
 * Keeps one grouped block on screen until it has played out, then plans the
 * next one. A block is only abandoned early after a seek out of its range or
 * when the lyric sheet or settings change.
 */
export class LyricGrouper {
  private readonly options: Partial<PlanOptions>;
  private units: CachedUnits | null = null;
  private block: CachedBlock | null = null;

  constructor(options: Partial<PlanOptions> = {}) {
    this.options = options;
  }

  /** Forget the current song's units and block. */
  reset(): void {
    this.units = null;
    this.block = null;
  }

  /** The text to put in the Discord state for this lyric position. */
  textFor(
    lines: readonly LyricLine[],
    positionMs: number,
    durationMs: number,
    instrumentalText: string,
    nowEpochMs: number,
    history: readonly number[],
    playing = true,
  ): string {
    const units = this.unitsFor(lines, durationMs, instrumentalText);
    const activeIndex = findLyricUnitIndex(units, positionMs);
    const block = this.block;

    if (block && activeIndex >= block.createdAtIndex && activeIndex <= block.endIndex) {
      return block.text;
    }

    const choice = planLyricBlock(units, positionMs, nowEpochMs, history, this.options, playing);
    if (!choice) return units[0]?.text ?? '';

    this.block = {
      createdAtIndex: activeIndex,
      startIndex: choice.startIndex,
      endIndex: choice.endIndex,
      text: choice.text,
    };
    return choice.text;
  }

  private unitsFor(lines: readonly LyricLine[], durationMs: number, instrumentalText: string): LyricUnit[] {
    const cached = this.units;
    if (
      cached &&
      cached.lines === lines &&
      cached.durationMs === durationMs &&
      cached.instrumentalText === instrumentalText
    ) {
      return cached.units;
    }

    const units = buildLyricUnits(lines, durationMs, instrumentalText);
    this.units = { lines, durationMs, instrumentalText, units };
    this.block = null;
    return units;
  }
}
