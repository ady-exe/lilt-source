import { DEFAULT_STATUS_DISPLAY, type StatusDisplay } from '../config.ts';
import type { Track } from '../types.ts';

/** Discord Rich Presence limits. */
export const MAX_TEXT = 128;
export const MAX_BUTTON_LABEL = 32;

/**
 * Discord's status_display_type values: which activity field is shown after
 * "Listening to…" in server and DM member lists.
 *
 * Lilt's two content choices ("song" and "lyric") always put the featured
 * content in `details`, so both use type 2 (details). "app" keeps the same
 * lyric-first card but asks Discord to show the app name instead (type 0).
 * Type 1 (state) is intentionally unused: it would show the bottom line while
 * the card still led with a different line, which is exactly the mismatch the
 * content choices remove.
 */
export const STATUS_DISPLAY_TYPE: Record<StatusDisplay, 0 | 1 | 2> = {
  song: 2,
  lyric: 2,
  app: 0,
};

/**
 * Discord draws the activity card's two text lines on one line each before
 * clipping them with an ellipsis. About this many characters fit on each.
 */
export const CARD_LINE_TEXT = 34;
/** A lyric that is too wide for one card line can use both. */
export const MAX_LYRIC_TEXT = CARD_LINE_TEXT * 2;

/** Artwork-only updates wait while this many sends are in Discord's window. */
export const ARTWORK_DEFER_MIN_SENDS = 2;

export interface ActivityPayload {
  /** 2 = Listening, so the status reads "Listening to <app name>". */
  type: 2;
  details: string;
  state: string;
  /**
   * 0 = app name, 1 = state, 2 = details. See STATUS_DISPLAY_TYPE above.
   */
  status_display_type: 0 | 1 | 2;
  assets?: {
    large_image: string;
    large_text?: string;
    large_url?: string;
  };
  details_url?: string;
  state_url?: string;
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
  /** Defaults to "lyric", the lyric-first layout. */
  statusDisplay?: StatusDisplay;
}

/** A small, display-ready description of the activity for the dashboard. */
export interface DiscordPreview {
  statusDisplay: StatusDisplay;
  /** Text Discord shows after "Listening to " in server and DM member lists. */
  statusLine: string;
  /** Top line of the activity card. */
  details: string;
  /** Bottom line of the activity card. */
  state: string;
  artworkUrl: string | null;
  progress: boolean;
  button: boolean;
  /** True when this preview was built from a sample track instead of playback. */
  example: boolean;
}

export interface PreviewOptions {
  /** The app name Discord shows for the "app" choice. */
  appName?: string;
  /** True when the activity is a built-in sample rather than a playing track. */
  example?: boolean;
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
 * Build the activity shown on Discord. The preference picks what leads the
 * card and the member list:
 *
 * - `song`: the card always reads `Title — Artist` on top and the current
 *   lyric (clipped to one card line) below. The album is the cover hover.
 * - `lyric` (default): a lyric that fits one card line reads on top with
 *   `Title — Artist` below; a longer lyric is split across both lines and
 *   `Title — Artist` moves to the cover hover. Member lists show the lyric.
 * - `app`: the same lyric-first card as `lyric`, but member lists show the
 *   Discord app name ("Listening to Lilt") instead of the lyric.
 *
 * Discord clips each card line with an ellipsis when it gets long, so the
 * layout for each preference is fixed: lines never swap places while a song
 * plays. The album cover is the large image, and when playing a progress bar
 * is attached from the current position.
 */
export function buildActivity(input: ActivityInput): ActivityResult {
  const display = input.statusDisplay ?? DEFAULT_STATUS_DISPLAY;
  const title = tidy(input.track.title) || 'Unknown track';
  const artist = tidy(input.track.artist) || 'Unknown artist';
  const album = tidy(input.track.album);
  const link = /^https:\/\//.test(input.track.url) ? input.track.url : '';
  const label = truncate(`${title} — ${artist}`, MAX_TEXT);
  const lyric = tidy(input.line) || tidy(input.instrumentalText) || '♪ ♪';

  let details: string;
  let state: string;
  let hover: string;

  if (display === 'song') {
    details = label;
    state = truncate(lyric, CARD_LINE_TEXT);
    hover = album || artist || label;
  } else if (Array.from(lyric).length <= CARD_LINE_TEXT) {
    details = lyric;
    state = label;
    hover = album || artist || label;
  } else {
    const twoLines = splitCardLines(lyric);
    if (twoLines) {
      details = twoLines[0];
      state = twoLines[1];
    } else {
      details = lyric;
      state = label;
    }
    hover = label;
  }

  details = atLeastTwo(truncate(details, MAX_TEXT), 'Lilt');
  state = atLeastTwo(truncate(state, MAX_TEXT), '♪ ♪');

  const payload: ActivityPayload = {
    type: 2,
    details,
    state,
    status_display_type: STATUS_DISPLAY_TYPE[display],
  };

  if (input.track.artworkUrl) {
    payload.assets = {
      large_image: input.track.artworkUrl,
      large_text: atLeastTwo(truncate(hover, MAX_TEXT), 'Album artwork'),
    };
    if (input.links && link) payload.assets.large_url = link;
  }
  if (input.links && link) {
    payload.details_url = link;
    payload.state_url = link;
  }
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

/** Describe how an activity looks in the dashboard preview. */
export function previewActivity(
  result: ActivityResult,
  statusDisplay: StatusDisplay,
  options: PreviewOptions = {},
): DiscordPreview {
  const payload = result.payload;
  return {
    statusDisplay,
    // Discord shows the app name for type 0 and `details` for type 2.
    statusLine: statusDisplay === 'app' ? (options.appName ?? 'Lilt') : payload.details,
    details: payload.details,
    state: payload.state,
    artworkUrl: payload.assets?.large_image ?? null,
    progress: payload.timestamps !== undefined,
    button: (payload.buttons?.length ?? 0) > 0,
    example: options.example ?? false,
  };
}

/**
 * Whether `next` differs from `previous` only in its artwork block (image,
 * hover text or artwork link). Such updates are cosmetic and can safely wait
 * for a quieter moment; every other change is treated as essential.
 */
export function isArtworkOnlyChange(previous: ActivityResult | null, next: ActivityResult | null): boolean {
  if (!previous || !next) return false;
  if (previous.signature === next.signature) return false;
  if (previous.startEpochMs !== next.startEpochMs) return false;
  const { assets: _previousAssets, ...previousRest } = previous.payload;
  const { assets: _nextAssets, ...nextRest } = next.payload;
  return JSON.stringify(previousRest) === JSON.stringify(nextRest);
}

/**
 * Cosmetic artwork updates are deferred once two or more updates are already
 * in Discord's 20.1 s window. With fewer sends an extra one cannot crowd out
 * the lyric plan; above that, the artwork rides along with the next lyric,
 * config or other essential update instead of shifting the plan.
 */
export function shouldDeferArtworkChange(
  previous: ActivityResult | null,
  next: ActivityResult | null,
  recentSendCount: number,
): boolean {
  return recentSendCount >= ARTWORK_DEFER_MIN_SENDS && isArtworkOnlyChange(previous, next);
}

/** A friendly activity for the "Test Discord status" button. */
export function buildTestActivity(statusDisplay: StatusDisplay = DEFAULT_STATUS_DISPLAY): ActivityResult {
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
