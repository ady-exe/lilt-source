import { UserError } from './errors.ts';

export const DEFAULT_DISCORD_CLIENT_ID = '';
export const DEFAULT_SPOTIFY_CLIENT_ID = '';
export const DEFAULT_INSTRUMENTAL_TEXT = '♪ ♪';
export const NO_LYRICS_TEXT = 'Lyrics not available';
export const LOADING_LYRICS_TEXT = 'Finding lyrics…';
export const LYRIC_DELAY_MIN = -5000;
export const LYRIC_DELAY_MAX = 5000;

export interface AppConfig {
  /** Discord application (client) ID. Empty turns Discord presence off. */
  discordClientId: string;
  /** Spotify application client ID. Empty turns Spotify off. */
  spotifyClientId: string;
  /** Keep showing the current lyric while playback is paused. */
  showWhenPaused: boolean;
  /** Add a "Listen on Spotify" button to the Discord activity. */
  listenButton: boolean;
  /** Make the song title and artwork link to the track on Spotify. */
  links: boolean;
  /** Text shown whenever no lyric line is active (intros, breaks, instrumentals). */
  instrumentalText: string;
  /** Positive values show lyrics later; negative values show them earlier. */
  lyricDelayMs: number;
}

export const DEFAULT_CONFIG: AppConfig = {
  discordClientId: DEFAULT_DISCORD_CLIENT_ID,
  spotifyClientId: DEFAULT_SPOTIFY_CLIENT_ID,
  showWhenPaused: true,
  listenButton: true,
  links: true,
  instrumentalText: DEFAULT_INSTRUMENTAL_TEXT,
  lyricDelayMs: 0,
};

const DISCORD_ID_PATTERN = /^\d{17,20}$/;
const SPOTIFY_ID_PATTERN = /^[0-9a-f]{32}$/i;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Coerce whatever is on disk into a valid config, falling back to defaults. */
export function normalizeConfig(raw: unknown): AppConfig {
  if (!isRecord(raw)) return { ...DEFAULT_CONFIG };

  const discord = typeof raw.discordClientId === 'string' ? raw.discordClientId.trim() : '';
  const spotify = typeof raw.spotifyClientId === 'string' ? raw.spotifyClientId.trim() : '';
  const instrumental = typeof raw.instrumentalText === 'string' ? raw.instrumentalText.trim() : '';
  const delay = typeof raw.lyricDelayMs === 'number' && Number.isFinite(raw.lyricDelayMs)
    ? Math.round(raw.lyricDelayMs)
    : DEFAULT_CONFIG.lyricDelayMs;

  return {
    discordClientId: DISCORD_ID_PATTERN.test(discord) ? discord : DEFAULT_DISCORD_CLIENT_ID,
    spotifyClientId: SPOTIFY_ID_PATTERN.test(spotify) ? spotify.toLowerCase() : DEFAULT_SPOTIFY_CLIENT_ID,
    showWhenPaused: typeof raw.showWhenPaused === 'boolean' ? raw.showWhenPaused : DEFAULT_CONFIG.showWhenPaused,
    listenButton: typeof raw.listenButton === 'boolean' ? raw.listenButton : DEFAULT_CONFIG.listenButton,
    links: typeof raw.links === 'boolean' ? raw.links : DEFAULT_CONFIG.links,
    instrumentalText: instrumental.length > 0
      ? Array.from(instrumental).slice(0, 128).join('')
      : DEFAULT_INSTRUMENTAL_TEXT,
    lyricDelayMs: clamp(delay, LYRIC_DELAY_MIN, LYRIC_DELAY_MAX),
  };
}

/**
 * Validate a partial update coming from the dashboard.
 * Throws a UserError with a readable message when something is wrong.
 */
export function validateConfigPatch(input: unknown): Partial<AppConfig> {
  if (!isRecord(input)) throw new UserError('Expected a JSON object with settings.');
  const patch: Partial<AppConfig> = {};

  if ('discordClientId' in input) {
    if (typeof input.discordClientId !== 'string') throw new UserError('Discord Application ID must be text.');
    const value = input.discordClientId.trim();
    if (value.length > 0 && !DISCORD_ID_PATTERN.test(value)) {
      throw new UserError('That does not look like a Discord Application ID. It should be a 17–20 digit number.');
    }
    patch.discordClientId = value;
  }

  if ('spotifyClientId' in input) {
    if (typeof input.spotifyClientId !== 'string') throw new UserError('Spotify Client ID must be text.');
    const value = input.spotifyClientId.trim();
    if (value.length > 0 && !SPOTIFY_ID_PATTERN.test(value)) {
      throw new UserError('That does not look like a Spotify Client ID. It should be 32 letters and numbers (0–9, a–f).');
    }
    patch.spotifyClientId = value.toLowerCase();
  }

  for (const key of ['showWhenPaused', 'listenButton', 'links'] as const) {
    if (key in input) {
      if (typeof input[key] !== 'boolean') throw new UserError(`${key} must be true or false.`);
      patch[key] = input[key];
    }
  }

  if ('instrumentalText' in input) {
    if (typeof input.instrumentalText !== 'string') throw new UserError('Instrumental text must be text.');
    const value = input.instrumentalText.trim();
    if (Array.from(value).length > 128) {
      throw new UserError('Keep the instrumental text to 128 characters or fewer.');
    }
    patch.instrumentalText = value.length > 0 ? value : DEFAULT_INSTRUMENTAL_TEXT;
  }

  if ('lyricDelayMs' in input) {
    const value = input.lyricDelayMs;
    if (typeof value !== 'number' || !Number.isFinite(value) || !Number.isInteger(value)) {
      throw new UserError('Lyric delay must be a whole number of milliseconds.');
    }
    if (value < LYRIC_DELAY_MIN || value > LYRIC_DELAY_MAX) {
      throw new UserError(`Lyric delay must be between ${LYRIC_DELAY_MIN} and ${LYRIC_DELAY_MAX} milliseconds.`);
    }
    patch.lyricDelayMs = value;
  }

  return patch;
}
