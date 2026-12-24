import type { Track } from '../types.ts';

/** Discord Rich Presence limits. */
export const MAX_TEXT = 128;
export const MAX_BUTTON_LABEL = 32;

export interface ActivityPayload {
  /** 2 = Listening, so the status reads "Listening to <app name>". */
  type: 2;
  details: string;
  state: string;
  /** 2 = show the song (details) next to the app name in the member list. */
  status_display_type: 2;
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

/**
 * Build the activity shown on Discord:
 *   line 1 (details): "Song Title — Artist"
 *   line 2 (state):   the lyric line that is playing right now
 * The album cover is the large image, the album name is its hover text, and
 * when playing a progress bar is attached from the current position.
 */
export function buildActivity(input: ActivityInput): ActivityResult {
  const title = tidy(input.track.title) || 'Unknown track';
  const artist = tidy(input.track.artist) || 'Unknown artist';
  const album = tidy(input.track.album);
  const link = /^https:\/\//.test(input.track.url) ? input.track.url : '';

  const details = atLeastTwo(truncate(`${title} — ${artist}`), 'Lilt');
  const state = atLeastTwo(truncate(tidy(input.line) || tidy(input.instrumentalText)), '♪ ♪');

  const payload: ActivityPayload = {
    type: 2,
    details,
    state,
    status_display_type: 2,
  };

  if (input.track.artworkUrl) {
    payload.assets = {
      large_image: input.track.artworkUrl,
      large_text: atLeastTwo(truncate(album || artist || details), 'Album artwork'),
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
export function buildTestActivity(): ActivityResult {
  const payload: ActivityPayload = {
    type: 2,
    details: 'Lilt test — Discord RPC works',
    state: 'Play a song on Spotify to go live',
    status_display_type: 2,
  };
  return {
    payload,
    signature: JSON.stringify({ ...payload, test: true }),
    startEpochMs: null,
  };
}
