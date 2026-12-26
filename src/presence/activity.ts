import type { StatusDisplay } from '../config.ts';
import type { Track } from '../types.ts';

/** Discord Rich Presence limits. */
export const MAX_TEXT = 128;
export const MAX_BUTTON_LABEL = 32;

/**
 * Discord's status_display_type values: which activity field is shown after
 * "Listening to…" in the member list.
 */
export const STATUS_DISPLAY_TYPE: Record<StatusDisplay, 0 | 1 | 2> = {
  name: 0,
  state: 1,
  details: 2,
};

/**
 * Discord draws the activity card's two text lines on one line each before
 * clipping them with an ellipsis. About this many characters fit on each.
 */
export const CARD_LINE_TEXT = 34;
/** A lyric that is too wide for one card line can use both. */
export const MAX_LYRIC_TEXT = CARD_LINE_TEXT * 2;

export interface ActivityPayload {
  /** 2 = Listening, so the status reads "Listening to <app name>". */
  type: 2;
  details: string;
  state: string;
  /**
   * 0 = app name, 1 = state (the lyric), 2 = details (the song). Defaults to
   * details, which is how Lilt has always looked in the member list.
   */
  status_display_type: 0 | 1 | 2;
  assets?: {
    large_image: string;
    large_text?: string;
    large_url?: string;
  };
  details_url?: string;
  buttons?: Array<{ label: string; url: string }>;
  timestamps?: { start: number; end: number };
}

export interface ActivityResult {
  payload: ActivityPayload;
  /** Stable fingerprint of what is shown; timestamps are left out on purpose. */
  signature: string;
  /** Unix ms of playback start when this activity carries a progress bar. */
  startEpochMs: number | null;
}

export interface ActivityInput {
  track: Track;
  isPlaying: boolean;
  positionMs: number;
  nowEpochMs: number;
  /** The single lyric or status line shown as the activity's state. */
  line: string;
  listenButton: boolean;
  links: boolean;
  instrumentalText: string;
  /** Defaults to "details" to match the original member-list status. */
  statusDisplay?: StatusDisplay;
}

/** Cut text to Discord's limit without splitting emoji or other surrogate pairs. */
export function truncate(value: string, max: number = MAX_TEXT): string {
  const characters = Array.from(value);
  if (characters.length <= max) return value;
  return characters.slice(0, Math.max(1, max - 1)).join('').trimEnd() + '…';
}

function tidy(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

/** Discord rejects fields shorter than two characters. */
function atLeastTwo(value: string, fallback: string): string {
  const tidyValue = tidy(value);
  const safe = tidyValue.length > 0 ? tidyValue : fallback;
  return Array.from(safe).length >= 2 ? safe : `${safe} `;
}

const BREAK_AFTER = new Set([',', ';', ':', '.', '!', '?', '…']);

/**
 * Break lyric text that is wider than one Discord card line into two lines
 * that each fit. Spaces are preferred, and breaks after punctuation win when
 * they are nearly as balanced. Text that already fits returns null; anything
 * longer than both lines is cut with an ellipsis first.
 */
export function splitCardLines(value: string, lineLength: number = CARD_LINE_TEXT): [string, string] | null {
  const limit = Math.max(4, Math.floor(lineLength));
  const characters = Array.from(truncate(tidy(value), limit * 2));
  const length = characters.length;
  if (length <= limit) return null;

  // Space split: the space itself is dropped and each side must still be at
  // least two characters for Discord.
  let best: { index: number; cost: number } | null = null;
  for (let index = 2; index <= length - 3; index++) {
    if (characters[index] !== ' ') continue;
    const topLength = index;
    const bottomLength = length - index - 1;
    if (topLength > limit || bottomLength > limit) continue;
    const punctuation = BREAK_AFTER.has(characters[index - 1] ?? '');
    const cost = Math.max(topLength, bottomLength) - (punctuation ? 2 : 0);
    // On a tie, let the top line take the longer piece: "I've been on my own"
    // over "for long enough" reads more naturally than the other way round.
    if (!best || cost <= best.cost) best = { index, cost };
  }

  if (best) {
    const top = characters.slice(0, best.index).join('').trimEnd();
    const bottom = characters.slice(best.index + 1).join('').trimStart();
    return [top, bottom];
  }

  // No usable space: split by character count without cutting a surrogate pair.
  const index = Math.min(limit, Math.max(length - limit, Math.floor(length / 2)));
  return [characters.slice(0, index).join('').trimEnd(), characters.slice(index).join('').trimStart()];
}

/**
 * Build the activity shown on Discord.
 *
 * Normally the card reads:
 *   line 1 (details): "Song Title — Artist"
 *   line 2 (state):   the lyric line that is playing right now
 *
 * Discord clips each card line with an ellipsis when it gets long. A lyric
 * that is wider than one card line therefore takes both lines — split into
 * two balanced halves — and the song and artist move to the cover's hover
 * text. The album cover is the large image, and when playing a progress bar
 * is attached from the current position.
 */
export function buildActivity(input: ActivityInput): ActivityResult {
  const title = tidy(input.track.title) || 'Unknown track';
  const artist = tidy(input.track.artist) || 'Unknown artist';
  const album = tidy(input.track.album);
  const link = /^https:\/\//.test(input.track.url) ? input.track.url : '';
  const label = truncate(`${title} — ${artist}`, MAX_TEXT);
  const lyric = tidy(input.line) || tidy(input.instrumentalText) || '♪ ♪';
  const twoLines = splitCardLines(lyric);

  const details = atLeastTwo(truncate(twoLines ? twoLines[0] : label, MAX_TEXT), 'Lilt');
  const state = atLeastTwo(truncate(twoLines ? twoLines[1] : lyric, MAX_TEXT), '♪ ♪');
  const hover = twoLines ? label : album || artist || label;

  const payload: ActivityPayload = {
    type: 2,
    details,
    state,
    status_display_type: STATUS_DISPLAY_TYPE[input.statusDisplay ?? 'details'],
  };

  if (input.track.artworkUrl) {
    payload.assets = {
      large_image: input.track.artworkUrl,
      large_text: atLeastTwo(truncate(hover, MAX_TEXT), 'Album artwork'),
    };
    if (input.links && link) payload.assets.large_url = link;
  }
  if (input.links && link) payload.details_url = link;
  if (input.listenButton && link) {
    payload.buttons = [{ label: truncate('Listen on Spotify', MAX_BUTTON_LABEL), url: link }];
  }

  let startEpochMs: number | null = null;
  if (input.isPlaying && input.track.durationMs > 0) {
    startEpochMs = Math.round(input.nowEpochMs - input.positionMs);
    payload.timestamps = {
      start: startEpochMs,
      end: startEpochMs + Math.round(input.track.durationMs),
    };
  }

  const { timestamps: _timestamps, ...shown } = payload;
  const signature = JSON.stringify({ ...shown, playing: startEpochMs !== null });
  return { payload, signature, startEpochMs };
}

/** A friendly activity for the "Test Discord status" button. */
export function buildTestActivity(statusDisplay: StatusDisplay = 'details'): ActivityResult {
  const payload: ActivityPayload = {
    type: 2,
    details: 'Lilt test — Discord RPC works',
    state: 'Play a song on Spotify to go live',
    status_display_type: STATUS_DISPLAY_TYPE[statusDisplay],
  };
  return {
    payload,
    signature: JSON.stringify({ ...payload, test: true }),
    startEpochMs: null,
  };
}
