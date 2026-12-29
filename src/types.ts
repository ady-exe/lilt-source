export interface Track {
  id: string;
  kind: 'track' | 'episode';
  title: string;
  artist: string;
  album: string;
  artworkUrl: string;
  url: string;
  durationMs: number;
  isLocal: boolean;
}

export interface PlaybackControls {
  playPause: boolean;
  next: boolean;
  previous: boolean;
  seek: boolean;
}

export type PlaybackAction = 'playPause' | 'next' | 'previous';

export interface PlaybackSnapshot {
  track: Track;
  isPlaying: boolean;
  /** Playback position when sampled, in milliseconds. */
  progressMs: number;
  /**
   * The value of performance.now() at the moment the sample was taken.
   * Using the monotonic clock keeps the lyric clock accurate even if the
   * system wall clock is adjusted.
   */
  measuredAt: number;
  /** Present when the playback source can report Spotify's transport buttons. */
  controls?: PlaybackControls;
}

export type PlayerUpdate =
  | { kind: 'track'; snapshot: PlaybackSnapshot }
  | { kind: 'nothing' }
  | { kind: 'ad' };

export interface LyricLine {
  timeMs: number;
  /** Empty strings are explicit breaks between sung passages. */
  text: string;
}

export type LyricsResult =
  | { status: 'synced'; lines: LyricLine[]; matched: string }
  | { status: 'instrumental' }
  | { status: 'unavailable'; reason: 'not-found' | 'no-synced-lyrics' | 'not-a-track' }
  | { status: 'error'; message: string };

export type CurrentLyrics =
  | { key: string; status: 'loading' }
  | ({ key: string } & LyricsResult);

export interface SpotifyStatus {
  /** True when the Spotify desktop app has an active media session. */
  detected: boolean;
  error: string | null;
}

export interface DiscordStatus {
  connected: boolean;
  user: string | null;
  error: string | null;
}
