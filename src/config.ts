import { UserError } from './errors.ts';

export const DEFAULT_DISCORD_CLIENT_ID = '';
export const DEFAULT_INSTRUMENTAL_TEXT = '♪ ♪';
export const NO_LYRICS_TEXT = 'Lyrics not available';
export const LOADING_LYRICS_TEXT = 'Finding lyrics…';
export const LYRIC_DELAY_MIN = -5000;
export const LYRIC_DELAY_MAX = 5000;

/**
 * What follows "Listening to…" in server and DM member lists: the song, the
 * lyric, or the Discord app name. This is independent of the activity card's
 * layout, so a lyric-first card can still show the song title in member lists.
 */
export const STATUS_DISPLAY_VALUES = ['song', 'lyric', 'app'] as const;
export type StatusDisplay = (typeof STATUS_DISPLAY_VALUES)[number];
export const DEFAULT_STATUS_DISPLAY: StatusDisplay = 'lyric';

/** Which content sits on the activity card's top line (the other is below). */
export const CARD_LAYOUT_VALUES = ['lyric', 'song'] as const;
export type CardLayout = (typeof CARD_LAYOUT_VALUES)[number];
export const DEFAULT_CARD_LAYOUT: CardLayout = 'lyric';

export const ACCENT_VALUES = ['coral', 'violet', 'mint', 'amber', 'sky'] as const;
export type AccentName = (typeof ACCENT_VALUES)[number];
export const DEFAULT_ACCENT: AccentName = 'coral';

export const DENSITY_VALUES = ['comfortable', 'compact'] as const;
export type DensityName = (typeof DENSITY_VALUES)[number];
export const DEFAULT_DENSITY: DensityName = 'comfortable';

export const SHORTCUT_ACTIONS = ['playPause', 'next', 'previous', 'toggleWindow', 'togglePresence'] as const;
export type ShortcutAction = (typeof SHORTCUT_ACTIONS)[number];
export interface ShortcutConfig {
  /** Canonical \"Ctrl+Alt+<key>\" strings; empty means off. */
  playPause: string;
  next: string;
  previous: string;
  toggleWindow: string;
  togglePresence: string;
}
export const DEFAULT_SHORTCUTS: ShortcutConfig = {
  playPause: '',
  next: '',
  previous: '',
  toggleWindow: '',
  togglePresence: '',
};
export const SHORTCUT_KEYS = [
  'A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M',
  'N', 'O', 'P', 'Q', 'R', 'S', 'T', 'U', 'V', 'W', 'X', 'Y', 'Z',
  '0', '1', '2', '3', '4', '5', '6', '7', '8', '9',
  'Space', 'Left', 'Right', 'Up', 'Down',
  'F1', 'F2', 'F3', 'F4', 'F5', 'F6', 'F7', 'F8', 'F9', 'F10', 'F11', 'F12',
] as const;
const SHORTCUT_PATTERN = /^Ctrl\+Alt\+(A|B|C|D|E|F|G|H|I|J|K|L|M|N|O|P|Q|R|S|T|U|V|W|X|Y|Z|[0-9]|Space|Left|Right|Up|Down|F(?:[1-9]|1[0-2]))$/;

export function isValidShortcut(value: unknown): value is string {
  return typeof value === 'string' && (value === '' || SHORTCUT_PATTERN.test(value));
}

export interface AppConfig {
  /** Discord application (client) ID. Empty turns Discord presence off. */
  discordClientId: string;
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
  /** What server and DM member lists show after "Listening to…". */
  statusDisplay: StatusDisplay;
  /** Which content sits on top of the activity card: the lyric or the song. */
  cardLayout: CardLayout;
  /** Keep local listening statistics in the data folder. Off means nothing is recorded. */
  statistics: boolean;
  /** Check GitHub for a newer Lilt automatically and notify when one is out. */
  autoUpdateCheck: boolean;
  /** Bring the Lilt window up by itself when a song starts playing. */
  openOnPlay: boolean;
  /** Accent colour for primary controls and highlights. */
  accent: AccentName;
  /** Comfortable or compact spacing in the dashboard. */
  density: DensityName;
  /** Gentle motion on the Now playing cover art while music plays. */
  animateArtwork: boolean;
  /** Disable animations even if Windows motion effects are on. */
  reducedMotion: boolean;
  /** Optional small always-on-top player window. */
  miniPlayer: boolean;
  /** Optional Windows notification when a new song starts. */
  notifyTrackChange: boolean;
  /** Optional global keyboard shortcuts (Ctrl+Alt+key). */
  shortcuts: ShortcutConfig;
}

export const DEFAULT_CONFIG: AppConfig = {
  discordClientId: DEFAULT_DISCORD_CLIENT_ID,
  showWhenPaused: true,
  listenButton: true,
  links: true,
  instrumentalText: DEFAULT_INSTRUMENTAL_TEXT,
  lyricDelayMs: 0,
  statusDisplay: DEFAULT_STATUS_DISPLAY,
  cardLayout: DEFAULT_CARD_LAYOUT,
  statistics: true,
  autoUpdateCheck: true,
  openOnPlay: false,
  accent: DEFAULT_ACCENT,
  density: DEFAULT_DENSITY,
  animateArtwork: true,
  reducedMotion: false,
  miniPlayer: false,
  notifyTrackChange: false,
  shortcuts: { ...DEFAULT_SHORTCUTS },
};

function isStatusDisplay(value: unknown): value is StatusDisplay {
  return typeof value === 'string' && (STATUS_DISPLAY_VALUES as readonly string[]).includes(value);
}

function isCardLayout(value: unknown): value is CardLayout {
  return typeof value === 'string' && (CARD_LAYOUT_VALUES as readonly string[]).includes(value);
}

function isAccent(value: unknown): value is AccentName {
  return typeof value === 'string' && (ACCENT_VALUES as readonly string[]).includes(value);
}

function isDensity(value: unknown): value is DensityName {
  return typeof value === 'string' && (DENSITY_VALUES as readonly string[]).includes(value);
}

function normalizeShortcuts(raw: unknown): ShortcutConfig {
  const source = isRecord(raw) ? raw : {};
  const result: ShortcutConfig = { ...DEFAULT_SHORTCUTS };
  const used = new Set<string>();
  for (const action of SHORTCUT_ACTIONS) {
    const value = source[action];
    if (isValidShortcut(value) && value !== '' && !used.has(value)) {
      result[action] = value;
      used.add(value);
    }
  }
  return result;
}

/**
 * Map the v1.3 choices (which named a Discord payload field) onto the v1.4
 * content choices. Configs without a valid value use the current default.
 */
function migrateStatusDisplay(value: unknown): StatusDisplay {
  if (isStatusDisplay(value)) return value;
  switch (value) {
    case 'details':
      return 'song';
    case 'state':
      return 'lyric';
    case 'name':
      return 'app';
    default:
      return DEFAULT_STATUS_DISPLAY;
  }
}

/**
 * Before 1.4.4 the member-list status also chose the card layout: "song" put
 * the song on top, while "lyric" and "app" put the lyric on top. Configs
 * without an explicit layout keep that old card.
 */
function migrateCardLayout(value: unknown, statusDisplay: StatusDisplay): CardLayout {
  if (isCardLayout(value)) return value;
  return statusDisplay === 'song' ? 'song' : DEFAULT_CARD_LAYOUT;
}

const DISCORD_ID_PATTERN = /^\d{17,20}$/;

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
  const instrumental = typeof raw.instrumentalText === 'string' ? raw.instrumentalText.trim() : '';
  const delay = typeof raw.lyricDelayMs === 'number' && Number.isFinite(raw.lyricDelayMs)
    ? Math.round(raw.lyricDelayMs)
    : DEFAULT_CONFIG.lyricDelayMs;
  const statusDisplay = migrateStatusDisplay(raw.statusDisplay);

  return {
    discordClientId: DISCORD_ID_PATTERN.test(discord) ? discord : DEFAULT_DISCORD_CLIENT_ID,
    showWhenPaused: typeof raw.showWhenPaused === 'boolean' ? raw.showWhenPaused : DEFAULT_CONFIG.showWhenPaused,
    listenButton: typeof raw.listenButton === 'boolean' ? raw.listenButton : DEFAULT_CONFIG.listenButton,
    links: typeof raw.links === 'boolean' ? raw.links : DEFAULT_CONFIG.links,
    instrumentalText: instrumental.length > 0
      ? Array.from(instrumental).slice(0, 128).join('')
      : DEFAULT_INSTRUMENTAL_TEXT,
    lyricDelayMs: clamp(delay, LYRIC_DELAY_MIN, LYRIC_DELAY_MAX),
    statusDisplay,
    cardLayout: migrateCardLayout(raw.cardLayout, statusDisplay),
    statistics: typeof raw.statistics === 'boolean' ? raw.statistics : DEFAULT_CONFIG.statistics,
    autoUpdateCheck: typeof raw.autoUpdateCheck === 'boolean' ? raw.autoUpdateCheck : DEFAULT_CONFIG.autoUpdateCheck,
    openOnPlay: typeof raw.openOnPlay === 'boolean' ? raw.openOnPlay : DEFAULT_CONFIG.openOnPlay,
    accent: isAccent(raw.accent) ? raw.accent : DEFAULT_ACCENT,
    density: isDensity(raw.density) ? raw.density : DEFAULT_DENSITY,
    animateArtwork: typeof raw.animateArtwork === 'boolean' ? raw.animateArtwork : DEFAULT_CONFIG.animateArtwork,
    reducedMotion: typeof raw.reducedMotion === 'boolean' ? raw.reducedMotion : DEFAULT_CONFIG.reducedMotion,
    miniPlayer: typeof raw.miniPlayer === 'boolean' ? raw.miniPlayer : DEFAULT_CONFIG.miniPlayer,
    notifyTrackChange: typeof raw.notifyTrackChange === 'boolean' ? raw.notifyTrackChange : DEFAULT_CONFIG.notifyTrackChange,
    shortcuts: normalizeShortcuts(raw.shortcuts),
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

  for (const key of [
    'showWhenPaused',
    'listenButton',
    'links',
    'statistics',
    'autoUpdateCheck',
    'openOnPlay',
    'animateArtwork',
    'reducedMotion',
    'miniPlayer',
    'notifyTrackChange',
  ] as const) {
    if (key in input) {
      if (typeof input[key] !== 'boolean') throw new UserError(`${key} must be true or false.`);
      patch[key] = input[key];
    }
  }

  if ('accent' in input) {
    if (!isAccent(input.accent)) throw new UserError('Accent must be coral, violet, mint, amber or sky.');
    patch.accent = input.accent;
  }

  if ('density' in input) {
    if (!isDensity(input.density)) throw new UserError('Density must be comfortable or compact.');
    patch.density = input.density;
  }

  if ('shortcuts' in input) {
    if (!isRecord(input.shortcuts)) throw new UserError('Shortcuts must be a JSON object.');
    const shortcuts: Partial<ShortcutConfig> = {};
    const seen = new Set<string>();
    for (const action of SHORTCUT_ACTIONS) {
      if (!(action in input.shortcuts)) continue;
      const value = input.shortcuts[action];
      if (!isValidShortcut(value)) {
        throw new UserError('Shortcuts must look like Ctrl+Alt+K, or be empty to turn one off.');
      }
      if (value !== '') {
        if (seen.has(value)) throw new UserError('Each shortcut can only be used for one action.');
        seen.add(value);
      }
      shortcuts[action] = value;
    }
    patch.shortcuts = shortcuts as ShortcutConfig;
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

  if ('statusDisplay' in input) {
    if (!isStatusDisplay(input.statusDisplay)) {
      throw new UserError('Status display must be song, lyric or app.');
    }
    patch.statusDisplay = input.statusDisplay;
  }

  if ('cardLayout' in input) {
    if (!isCardLayout(input.cardLayout)) {
      throw new UserError('Card layout must be lyric or song.');
    }
    patch.cardLayout = input.cardLayout;
  }

  return patch;
}
