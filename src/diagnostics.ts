import type { AppConfig } from './config.ts';
import type { LogEntry } from './log.ts';
import type { LyricDisplay } from './nowPlaying.ts';
import type { PublisherStatus } from './presence/publisher.ts';
import type { ListeningStats } from './stats.ts';
import type { CurrentLyrics, DiscordStatus, SpotifyStatus, Track } from './types.ts';

export type DiagnosticTone = 'ok' | 'warn' | 'bad' | 'idle';

/** One live check in the dashboard's Diagnostics panel. */
export interface DiagnosticCheck {
  id: 'spotify' | 'lyrics' | 'discord' | 'presence' | 'statistics';
  label: string;
  tone: DiagnosticTone;
  /** A short status word, e.g. "Playing" or "Rate-limited". */
  headline: string;
  /** One sentence explaining what is happening and what it means. */
  detail: string;
}

export interface DiagnosticsReport {
  generatedAt: number;
  version: string;
  checks: DiagnosticCheck[];
  dataDir: string;
  logPath: string;
  /** Newest first. */
  recent: LogEntry[];
}

export interface DiagnosticNowPlaying {
  track: Track;
  isPlaying: boolean;
  durationMs: number;
  lyrics: LyricDisplay;
}

export interface DiagnosticsInput {
  now: number;
  version: string;
  config: AppConfig;
  spotify: SpotifyStatus;
  discord: DiscordStatus & { configured: boolean; rpcError: string | null };
  presence: PublisherStatus & { testActive: boolean; artworkDeferred: boolean; paused?: boolean };
  nowPlaying: DiagnosticNowPlaying | null;
  lyrics: CurrentLyrics | null;
  absence: 'nothing' | 'ad' | null;
  statistics: ListeningStats;
  recent: LogEntry[];
  dataDir: string;
  logPath: string;
  recentLimit?: number;
}

export const DIAGNOSTICS_RECENT_LIMIT = 12;

/** A short, friendly duration: "45 s", "12 min", "1 h 20 min". */
export function formatListeningTime(ms: number): string {
  const totalSeconds = Math.max(0, Math.round(ms / 1000));
  if (totalSeconds < 60) return `${totalSeconds} s`;
  const totalMinutes = Math.round(totalSeconds / 60);
  if (totalMinutes < 60) return `${totalMinutes} min`;
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return minutes > 0 ? `${hours} h ${minutes} min` : `${hours} h`;
}

function clockTime(epochMs: number): string {
  const date = new Date(epochMs);
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  const seconds = String(date.getSeconds()).padStart(2, '0');
  return `${hours}:${minutes}:${seconds}`;
}

function spotifyCheck(input: DiagnosticsInput): DiagnosticCheck {
  const { spotify, nowPlaying, absence } = input;
  if (spotify.error) {
    return {
      id: 'spotify',
      label: 'Spotify desktop',
      tone: 'bad',
      headline: 'Lookup problem',
      detail: spotify.error,
    };
  }
  if (spotify.detected && nowPlaying) {
    const track = nowPlaying.track;
    return {
      id: 'spotify',
      label: 'Spotify desktop',
      tone: 'ok',
      headline: nowPlaying.isPlaying ? 'Playing' : 'Paused',
      detail: `${nowPlaying.isPlaying ? 'Playing' : 'Paused on'} ${track.title} — ${track.artist}.`,
    };
  }
  if (spotify.detected) {
    if (absence === 'ad') {
      return {
        id: 'spotify',
        label: 'Spotify desktop',
        tone: 'warn',
        headline: 'Ad break',
        detail: 'Spotify is playing an ad, so Lilt hides your Discord status until the music comes back.',
      };
    }
    return {
      id: 'spotify',
      label: 'Spotify desktop',
      tone: 'idle',
      headline: 'Nothing playing',
      detail: 'Spotify desktop is open, but no song is playing right now.',
    };
  }
  return {
    id: 'spotify',
    label: 'Spotify desktop',
    tone: 'idle',
    headline: 'Waiting for Spotify',
    detail: 'Open the Spotify desktop app on this PC and play a song.',
  };
}

function lyricsCheck(input: DiagnosticsInput): DiagnosticCheck {
  const { nowPlaying, lyrics } = input;
  if (!nowPlaying) {
    return {
      id: 'lyrics',
      label: 'Lyrics',
      tone: 'idle',
      headline: 'Waiting for a song',
      detail: 'Lyrics are looked up on LRCLIB as soon as something plays.',
    };
  }
  const display = nowPlaying.lyrics;
  const song = `${nowPlaying.track.title} — ${nowPlaying.track.artist}`;
  if (!lyrics || lyrics.status === 'loading' || display.status === 'loading') {
    return {
      id: 'lyrics',
      label: 'Lyrics',
      tone: 'warn',
      headline: 'Looking up',
      detail: `Searching LRCLIB for lyrics to ${song}.`,
    };
  }
  switch (lyrics.status) {
    case 'synced':
      return {
        id: 'lyrics',
        label: 'Lyrics',
        tone: 'ok',
        headline: 'Synced lyrics found',
        detail: `${lyrics.lines.length} timed ${lyrics.lines.length === 1 ? 'line' : 'lines'} matched to ${song}.`,
      };
    case 'instrumental':
      return {
        id: 'lyrics',
        label: 'Lyrics',
        tone: 'ok',
        headline: 'Instrumental',
        detail: `${song} is marked instrumental, so Lilt shows your instrumental text.`,
      };
    case 'unavailable':
      return {
        id: 'lyrics',
        label: 'Lyrics',
        tone: 'warn',
        headline: 'No synced lyrics',
        detail:
          lyrics.reason === 'no-synced-lyrics'
            ? `LRCLIB has no synced lyrics for ${song}, so Lilt shows the song only.`
            : lyrics.reason === 'not-a-track'
              ? 'This item is not a music track, so Lilt shows the song only.'
              : `No lyrics were found on LRCLIB for ${song}, so Lilt shows the song only.`,
      };
    case 'error':
      return {
        id: 'lyrics',
        label: 'Lyrics',
        tone: 'bad',
        headline: 'Lookup failed',
        detail: `${display.detail} Lilt retries automatically in a few seconds.`,
      };
  }
}

function discordCheck(input: DiagnosticsInput): DiagnosticCheck {
  const discord = input.discord;
  if (!discord.configured) {
    return {
      id: 'discord',
      label: 'Discord',
      tone: 'idle',
      headline: 'Not set up',
      detail: 'Add your Discord Application ID to go live.',
    };
  }
  if (discord.connected) {
    return {
      id: 'discord',
      label: 'Discord',
      tone: 'ok',
      headline: 'Connected',
      detail: discord.user ? `Connected to Discord as ${discord.user}.` : 'Connected to the Discord desktop app.',
    };
  }
  if (discord.error) {
    const missing = discord.error.toLowerCase().indexOf('not found') !== -1;
    return {
      id: 'discord',
      label: 'Discord',
      tone: missing ? 'warn' : 'bad',
      headline: missing ? 'Open Discord' : 'Connection problem',
      detail: discord.error,
    };
  }
  return {
    id: 'discord',
    label: 'Discord',
    tone: 'warn',
    headline: 'Connecting',
    detail: 'Looking for the Discord desktop app on this PC.',
  };
}

function presenceCheck(input: DiagnosticsInput): DiagnosticCheck {
  const { discord, presence, nowPlaying, now, config } = input;
  if (!discord.configured) {
    return {
      id: 'presence',
      label: 'Discord status',
      tone: 'idle',
      headline: 'Not sending',
      detail: 'Nothing is sent to Discord until it is set up.',
    };
  }
  if (presence.paused) {
    return {
      id: 'presence',
      label: 'Discord status',
      tone: 'idle',
      headline: 'Paused',
      detail: 'Discord presence is paused from the tray menu. Choose Resume Discord presence there to show your status again.',
    };
  }
  if (discord.rpcError) {
    return {
      id: 'presence',
      label: 'Discord status',
      tone: 'bad',
      headline: 'Update rejected',
      detail: `The last update was rejected by Discord: ${discord.rpcError}`,
    };
  }
  if (!discord.connected) {
    const last = presence.lastSentAt ? ` Last successful update was at ${clockTime(presence.lastSentAt)}.` : '';
    return {
      id: 'presence',
      label: 'Discord status',
      tone: 'warn',
      headline: 'Waiting for Discord',
      detail: `The activity goes out as soon as Discord connects.${last}`,
    };
  }
  if (presence.testActive) {
    return {
      id: 'presence',
      label: 'Discord status',
      tone: 'ok',
      headline: 'Test status',
      detail: 'Showing a test activity on Discord for a few seconds.',
    };
  }
  if (presence.pending && presence.nextAllowedAt !== null) {
    const seconds = Math.max(1, Math.ceil((presence.nextAllowedAt - now) / 1000));
    return {
      id: 'presence',
      label: 'Discord status',
      tone: 'warn',
      headline: 'Rate-limited',
      detail: `Waiting ${seconds} s for a free Discord update slot (${presence.sentInWindow} of ${presence.maxUpdates} used in the last ${Math.round(presence.windowMs / 1000)} s). The newest status goes out then.`,
    };
  }
  if (nowPlaying) {
    if (!nowPlaying.isPlaying && !config.showWhenPaused) {
      return {
        id: 'presence',
        label: 'Discord status',
        tone: 'idle',
        headline: 'Paused',
        detail: 'Playback is paused and "Show while paused" is off, so your status is hidden.',
      };
    }
    const last = presence.lastSentAt ? ` Last update at ${clockTime(presence.lastSentAt)}.` : '';
    if (!presence.lastSentAt) {
      return {
        id: 'presence',
        label: 'Discord status',
        tone: 'ok',
        headline: 'Connected',
        detail: 'Waiting to send the first update for this song.',
      };
    }
    const deferred = presence.artworkDeferred
      ? ' A cover-art update is waiting for a quieter moment so it does not delay lyrics.'
      : '';
    return {
      id: 'presence',
      label: 'Discord status',
      tone: 'ok',
      headline: nowPlaying.isPlaying ? 'Live on Discord' : 'Shown on Discord (paused)',
      detail: `${nowPlaying.isPlaying ? 'Your lyric and song are being sent to Discord.' : 'The paused song and lyric are shown on Discord.'}${last}${deferred}`,
    };
  }
  if (presence.lastSentAt) {
    return {
      id: 'presence',
      label: 'Discord status',
      tone: 'idle',
      headline: 'Idle',
      detail: `Connected. Last successful update at ${clockTime(presence.lastSentAt)}.`,
    };
  }
  return {
    id: 'presence',
    label: 'Discord status',
    tone: 'idle',
    headline: 'Idle',
    detail: 'Connected. Nothing is shown while nothing plays.',
  };
}

function statisticsCheck(statistics: ListeningStats): DiagnosticCheck {
  if (!statistics.enabled) {
    return {
      id: 'statistics',
      label: 'Statistics',
      tone: 'idle',
      headline: 'Off',
      detail: 'Nothing is recorded. Turn on "Record listening statistics" to start keeping local counts.',
    };
  }
  if (!statistics.available) {
    return {
      id: 'statistics',
      label: 'Statistics',
      tone: 'bad',
      headline: 'Unavailable',
      detail: statistics.error ?? 'The statistics database could not be opened.',
    };
  }
  if (statistics.totalPlays === 0) {
    return {
      id: 'statistics',
      label: 'Statistics',
      tone: 'ok',
      headline: 'Recording locally',
      detail: 'No plays saved yet. A song counts once it has played for five seconds.',
    };
  }
  return {
    id: 'statistics',
    label: 'Statistics',
    tone: 'ok',
    headline: 'Recording locally',
    detail: `${statistics.totalPlays} ${statistics.totalPlays === 1 ? 'play' : 'plays'} and ${formatListeningTime(statistics.totalListenedMs)} saved. New plays are written as they happen.`,
  };
}

/** Work out the live Diagnostics panel from the app's current state. */
export function buildDiagnostics(input: DiagnosticsInput): DiagnosticsReport {
  const checks: DiagnosticCheck[] = [
    spotifyCheck(input),
    lyricsCheck(input),
    discordCheck(input),
    presenceCheck(input),
    statisticsCheck(input.statistics),
  ];
  const limit = input.recentLimit ?? DIAGNOSTICS_RECENT_LIMIT;
  return {
    generatedAt: input.now,
    version: input.version,
    checks,
    dataDir: input.dataDir,
    logPath: input.logPath,
    recent: input.recent.slice(0, limit),
  };
}
