import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_CONFIG, type AppConfig } from '../src/config.ts';
import {
  buildDiagnostics,
  DIAGNOSTICS_RECENT_LIMIT,
  formatListeningTime,
  type DiagnosticCheck,
  type DiagnosticsInput,
} from '../src/diagnostics.ts';
import type { ListeningStats } from '../src/stats.ts';
import type { CurrentLyrics, Track } from '../src/types.ts';

const TRACK: Track = {
  id: 'smtc:The Weeknd|Blinding Lights',
  kind: 'track',
  title: 'Blinding Lights',
  artist: 'The Weeknd',
  album: 'After Hours',
  artworkUrl: '',
  url: 'https://open.spotify.com/track/0VjIjW4GlUZAMYd2vXMi3b',
  durationMs: 200_040,
  isLocal: false,
};

const NOW = new Date(2026, 11, 28, 14, 5, 9, 0).getTime();

function makeStats(overrides: Partial<ListeningStats> = {}): ListeningStats {
  return {
    enabled: true,
    available: true,
    error: null,
    schemaVersion: 1,
    revision: 3,
    databaseBytes: 20_480,
    totalListenedMs: 0,
    totalPlays: 0,
    uniqueArtists: 0,
    uniqueTracks: 0,
    firstPlayedAt: null,
    lastPlayedAt: null,
    topArtists: [],
    topTracks: [],
    last7Days: [],
    history: [],
    historyLimit: 8,
    ...overrides,
  };
}

function syncedLyrics(lineCount = 42): CurrentLyrics {
  return {
    key: TRACK.id,
    status: 'synced',
    matched: 'Blinding Lights — The Weeknd',
    lines: Array.from({ length: lineCount }, (_, index) => ({ timeMs: index * 1000, text: `Line ${index + 1}` })),
  };
}

function makeConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return { ...DEFAULT_CONFIG, ...overrides };
}

function makeInput(overrides: Partial<DiagnosticsInput> = {}): DiagnosticsInput {
  return {
    now: NOW,
    version: '1.5.0',
    config: makeConfig(),
    spotify: { detected: false, error: null },
    discord: { configured: false, connected: false, user: null, error: null, rpcError: null },
    presence: {
      sentInWindow: 0,
      maxUpdates: 5,
      windowMs: 20_100,
      minIntervalMs: 4000,
      lastSentAt: null,
      nextAllowedAt: null,
      pending: false,
      waitingForConnection: false,
      testActive: false,
      artworkDeferred: false,
    },
    nowPlaying: null,
    lyrics: null,
    absence: null,
    statistics: makeStats(),
    recent: [],
    dataDir: 'C:\\Users\\you\\AppData\\Roaming\\Lilt',
    logPath: 'C:\\Users\\you\\AppData\\Roaming\\Lilt\\lilt.log',
    ...overrides,
  };
}

function checksById(input: DiagnosticsInput): Record<string, DiagnosticCheck> {
  const report = buildDiagnostics(input);
  assert.equal(report.checks.length, 5);
  return Object.fromEntries(report.checks.map((check) => [check.id, check]));
}

function liveNowPlaying(isPlaying = true, lyricLine = "I've been on my own for long enough") {
  return {
    track: TRACK,
    isPlaying,
    durationMs: TRACK.durationMs,
    lyrics: {
      status: 'synced' as const,
      line: lyricLine,
      detail: 'Blinding Lights — The Weeknd',
    },
  };
}

test('buildDiagnostics reports an idle, unconfigured app and keeps recent lines newest first', () => {
  const recent = Array.from({ length: 20 }, (_, index) => ({
    at: NOW - index * 1000,
    level: index % 5 === 0 ? ('warn' as const) : ('info' as const),
    message: `Line ${index + 1}`,
  }));
  const input = makeInput({ recent });
  const report = buildDiagnostics(input);
  assert.equal(report.generatedAt, NOW);
  assert.equal(report.version, '1.5.0');
  assert.equal(report.dataDir, input.dataDir);
  assert.equal(report.logPath, input.logPath);
  assert.equal(report.recent.length, DIAGNOSTICS_RECENT_LIMIT);
  assert.equal(report.recent[0]?.message, 'Line 1');
  assert.equal(report.recent[1]?.message, 'Line 2');
  assert.equal(buildDiagnostics(makeInput({ recent, recentLimit: 3 })).recent.length, 3);

  const checks = checksById(input);
  assert.equal(checks.spotify?.tone, 'idle');
  assert.equal(checks.spotify?.headline, 'Waiting for Spotify');
  assert.equal(checks.lyrics?.tone, 'idle');
  assert.equal(checks.lyrics?.headline, 'Waiting for a song');
  assert.equal(checks.discord?.tone, 'idle');
  assert.equal(checks.discord?.headline, 'Not set up');
  assert.equal(checks.presence?.tone, 'idle');
  assert.equal(checks.presence?.headline, 'Not sending');
  assert.equal(checks.statistics?.tone, 'ok');
  assert.equal(checks.statistics?.headline, 'Recording locally');
  assert.equal(checks.statistics?.detail, 'No plays saved yet. A song counts once it has played for five seconds.');
});

test('buildDiagnostics shows a healthy live session and the last successful Discord update', () => {
  const lastSentAt = new Date(2026, 11, 28, 14, 5, 2, 0).getTime();
  const checks = checksById(
    makeInput({
      config: makeConfig({ discordClientId: '123456789012345678' }),
      spotify: { detected: true, error: null },
      discord: { configured: true, connected: true, user: 'ady', error: null, rpcError: null },
      presence: {
        sentInWindow: 1,
        maxUpdates: 5,
        windowMs: 20_100,
        minIntervalMs: 4000,
        lastSentAt,
        nextAllowedAt: null,
        pending: false,
        waitingForConnection: false,
        testActive: false,
        artworkDeferred: false,
      },
      nowPlaying: liveNowPlaying(),
      lyrics: syncedLyrics(42),
      statistics: makeStats({
        totalListenedMs: 4_865_000,
        totalPlays: 23,
        uniqueArtists: 9,
        uniqueTracks: 14,
        firstPlayedAt: NOW - 5 * 86_400_000,
        lastPlayedAt: NOW - 600_000,
      }),
    }),
  );

  assert.equal(checks.spotify?.tone, 'ok');
  assert.equal(checks.spotify?.headline, 'Playing');
  assert.equal(checks.spotify?.detail, 'Playing Blinding Lights — The Weeknd.');
  assert.equal(checks.lyrics?.tone, 'ok');
  assert.equal(checks.lyrics?.headline, 'Synced lyrics found');
  assert.equal(checks.lyrics?.detail, '42 timed lines matched to Blinding Lights — The Weeknd.');
  assert.equal(checks.discord?.tone, 'ok');
  assert.equal(checks.discord?.headline, 'Connected');
  assert.equal(checks.discord?.detail, 'Connected to Discord as ady.');
  assert.equal(checks.presence?.tone, 'ok');
  assert.equal(checks.presence?.headline, 'Live on Discord');
  assert.match(checks.presence?.detail ?? '', /Last update at 14:05:02\./);
  assert.equal(checks.statistics?.tone, 'ok');
  assert.equal(checks.statistics?.detail, '23 plays and 1 h 21 min saved. New plays are written as they happen.');

  // One line and one play use singular wording.
  const singular = checksById(
    makeInput({
      nowPlaying: liveNowPlaying(),
      lyrics: syncedLyrics(1),
      statistics: makeStats({ totalPlays: 1, totalListenedMs: 45_000 }),
    }),
  );
  assert.equal(singular.lyrics?.detail, '1 timed line matched to Blinding Lights — The Weeknd.');
  assert.equal(singular.statistics?.detail, '1 play and 45 s saved. New plays are written as they happen.');
});

test('buildDiagnostics explains a paused song with and without "Show while paused"', () => {
  const base = {
    config: makeConfig({ discordClientId: '123456789012345678' }),
    spotify: { detected: true, error: null },
    discord: { configured: true, connected: true, user: null, error: null, rpcError: null },
    nowPlaying: liveNowPlaying(false),
    lyrics: syncedLyrics(10),
  };

  const hidden = checksById(
    makeInput({
      ...base,
      config: makeConfig({ discordClientId: '123456789012345678', showWhenPaused: false }),
      presence: {
        sentInWindow: 0,
        maxUpdates: 5,
        windowMs: 20_100,
        minIntervalMs: 4000,
        lastSentAt: NOW - 5000,
        nextAllowedAt: null,
        pending: false,
        waitingForConnection: false,
        testActive: false,
        artworkDeferred: false,
      },
    }),
  );
  assert.equal(hidden.spotify?.headline, 'Paused');
  assert.equal(hidden.spotify?.detail, 'Paused on Blinding Lights — The Weeknd.');
  assert.equal(hidden.presence?.tone, 'idle');
  assert.equal(hidden.presence?.headline, 'Paused');
  assert.equal(hidden.presence?.detail, 'Playback is paused and "Show while paused" is off, so your status is hidden.');

  const shown = checksById(
    makeInput({
      ...base,
      presence: {
        sentInWindow: 0,
        maxUpdates: 5,
        windowMs: 20_100,
        minIntervalMs: 4000,
        lastSentAt: NOW - 5000,
        nextAllowedAt: null,
        pending: false,
        waitingForConnection: false,
        testActive: false,
        artworkDeferred: false,
      },
    }),
  );
  assert.equal(shown.presence?.tone, 'ok');
  assert.equal(shown.presence?.headline, 'Shown on Discord (paused)');
  assert.match(shown.presence?.detail ?? '', /The paused song and lyric are shown on Discord\./);
});

test('buildDiagnostics reports every lyrics lookup outcome', () => {
  const connected = {
    config: makeConfig({ discordClientId: '123456789012345678' }),
    spotify: { detected: true, error: null },
    discord: { configured: true, connected: true, user: 'ady', error: null, rpcError: null },
    nowPlaying: liveNowPlaying(),
  };

  const loading = checksById(makeInput(connected));
  assert.equal(loading.lyrics?.tone, 'warn');
  assert.equal(loading.lyrics?.headline, 'Looking up');
  assert.equal(loading.lyrics?.detail, 'Searching LRCLIB for lyrics to Blinding Lights — The Weeknd.');

  const instrumental = checksById(
    makeInput({
      ...connected,
      nowPlaying: {
        ...liveNowPlaying(),
        lyrics: { status: 'instrumental', line: '♪ ♪', detail: 'Instrumental track' },
      },
      lyrics: { key: TRACK.id, status: 'instrumental' },
    }),
  );
  assert.equal(instrumental.lyrics?.tone, 'ok');
  assert.equal(instrumental.lyrics?.headline, 'Instrumental');
  assert.match(instrumental.lyrics?.detail ?? '', /marked instrumental, so Lilt shows your instrumental text/);

  for (const [reason, expected] of [
    ['no-synced-lyrics', 'LRCLIB has no synced lyrics for Blinding Lights — The Weeknd, so Lilt shows the song only.'],
    ['not-a-track', 'This item is not a music track, so Lilt shows the song only.'],
    ['not-found', 'No lyrics were found on LRCLIB for Blinding Lights — The Weeknd, so Lilt shows the song only.'],
  ] as const) {
    const unavailable = checksById(
      makeInput({
        ...connected,
        nowPlaying: {
          ...liveNowPlaying(),
          lyrics: { status: 'unavailable', line: 'Lyrics not available', detail: 'No lyrics found on LRCLIB' },
        },
        lyrics: { key: TRACK.id, status: 'unavailable', reason },
      }),
    );
    assert.equal(unavailable.lyrics?.tone, 'warn', reason);
    assert.equal(unavailable.lyrics?.headline, 'No synced lyrics', reason);
    assert.equal(unavailable.lyrics?.detail, expected, reason);
  }

  const failed = checksById(
    makeInput({
      ...connected,
      nowPlaying: {
        ...liveNowPlaying(),
        lyrics: { status: 'error', line: 'Lyrics not available', detail: 'LRCLIB timed out.' },
      },
      lyrics: { key: TRACK.id, status: 'error', message: 'LRCLIB timed out.' },
    }),
  );
  assert.equal(failed.lyrics?.tone, 'bad');
  assert.equal(failed.lyrics?.headline, 'Lookup failed');
  assert.equal(failed.lyrics?.detail, 'LRCLIB timed out. Lilt retries automatically in a few seconds.');
});

test('buildDiagnostics covers Spotify problems, ads and Discord connection states', () => {
  const spotifyError = checksById(makeInput({ spotify: { detected: false, error: 'Windows media lookup stopped. Restarting…' } }));
  assert.equal(spotifyError.spotify?.tone, 'bad');
  assert.equal(spotifyError.spotify?.headline, 'Lookup problem');
  assert.equal(spotifyError.spotify?.detail, 'Windows media lookup stopped. Restarting…');

  const ad = checksById(makeInput({ spotify: { detected: true, error: null }, absence: 'ad' }));
  assert.equal(ad.spotify?.tone, 'warn');
  assert.equal(ad.spotify?.headline, 'Ad break');

  const nothingPlaying = checksById(makeInput({ spotify: { detected: true, error: null } }));
  assert.equal(nothingPlaying.spotify?.tone, 'idle');
  assert.equal(nothingPlaying.spotify?.headline, 'Nothing playing');

  const configured = makeConfig({ discordClientId: '123456789012345678' });
  const connecting = checksById(
    makeInput({ config: configured, discord: { configured: true, connected: false, user: null, error: null, rpcError: null } }),
  );
  assert.equal(connecting.discord?.tone, 'warn');
  assert.equal(connecting.discord?.headline, 'Connecting');
  assert.equal(connecting.discord?.detail, 'Looking for the Discord desktop app on this PC.');

  const missingApp = checksById(
    makeInput({
      config: configured,
      discord: { configured: true, connected: false, user: null, error: 'Discord desktop app not found. Open Discord to go live.', rpcError: null },
    }),
  );
  assert.equal(missingApp.discord?.tone, 'warn');
  assert.equal(missingApp.discord?.headline, 'Open Discord');
  assert.match(missingApp.discord?.detail ?? '', /not found/);
  assert.equal(missingApp.presence?.headline, 'Waiting for Discord');

  const rejected = checksById(
    makeInput({
      config: configured,
      discord: { configured: true, connected: false, user: null, error: 'Discord rejected the Application ID: Invalid Client ID', rpcError: null },
    }),
  );
  assert.equal(rejected.discord?.tone, 'bad');
  assert.equal(rejected.discord?.headline, 'Connection problem');
  assert.match(rejected.discord?.detail ?? '', /Invalid Client ID/);
});

test('buildDiagnostics explains presence waits: rate limits, test status, rejections and idle', () => {
  const configured = makeConfig({ discordClientId: '123456789012345678' });
  const connected = { configured: true, connected: true, user: 'ady', error: null, rpcError: null };

  const rateLimited = checksById(
    makeInput({
      config: configured,
      discord: connected,
      presence: {
        sentInWindow: 3,
        maxUpdates: 5,
        windowMs: 20_100,
        minIntervalMs: 4000,
        lastSentAt: NOW - 6000,
        nextAllowedAt: NOW + 6400,
        pending: true,
        waitingForConnection: false,
        testActive: false,
        artworkDeferred: false,
      },
    }),
  );
  assert.equal(rateLimited.presence?.tone, 'warn');
  assert.equal(rateLimited.presence?.headline, 'Rate-limited');
  assert.equal(
    rateLimited.presence?.detail,
    'Waiting 7 s for a free Discord update slot (3 of 5 used in the last 20 s). The newest status goes out then.',
  );

  const rejectedUpdate = checksById(
    makeInput({
      config: configured,
      discord: { ...connected, rpcError: 'Invalid Activity' },
    }),
  );
  assert.equal(rejectedUpdate.presence?.tone, 'bad');
  assert.equal(rejectedUpdate.presence?.headline, 'Update rejected');
  assert.equal(rejectedUpdate.presence?.detail, 'The last update was rejected by Discord: Invalid Activity');

  const testStatus = checksById(
    makeInput({
      config: configured,
      discord: connected,
      presence: {
        sentInWindow: 0,
        maxUpdates: 5,
        windowMs: 20_100,
        minIntervalMs: 4000,
        lastSentAt: NOW - 1000,
        nextAllowedAt: null,
        pending: false,
        waitingForConnection: false,
        testActive: true,
        artworkDeferred: false,
      },
    }),
  );
  assert.equal(testStatus.presence?.tone, 'ok');
  assert.equal(testStatus.presence?.headline, 'Test status');

  const firstUpdate = checksById(
    makeInput({
      config: configured,
      discord: connected,
      nowPlaying: liveNowPlaying(),
      lyrics: syncedLyrics(5),
    }),
  );
  assert.equal(firstUpdate.presence?.tone, 'ok');
  assert.equal(firstUpdate.presence?.headline, 'Connected');
  assert.equal(firstUpdate.presence?.detail, 'Waiting to send the first update for this song.');

  const deferredArt = checksById(
    makeInput({
      config: configured,
      discord: connected,
      nowPlaying: liveNowPlaying(),
      lyrics: syncedLyrics(5),
      presence: {
        sentInWindow: 2,
        maxUpdates: 5,
        windowMs: 20_100,
        minIntervalMs: 4000,
        lastSentAt: NOW - 3000,
        nextAllowedAt: null,
        pending: false,
        waitingForConnection: false,
        testActive: false,
        artworkDeferred: true,
      },
    }),
  );
  assert.match(deferredArt.presence?.detail ?? '', /A cover-art update is waiting for a quieter moment/);

  const idleWithHistory = checksById(
    makeInput({
      config: configured,
      discord: connected,
      presence: {
        sentInWindow: 0,
        maxUpdates: 5,
        windowMs: 20_100,
        minIntervalMs: 4000,
        lastSentAt: NOW - 60_000,
        nextAllowedAt: null,
        pending: false,
        waitingForConnection: false,
        testActive: false,
        artworkDeferred: false,
      },
    }),
  );
  assert.equal(idleWithHistory.presence?.tone, 'idle');
  assert.equal(idleWithHistory.presence?.headline, 'Idle');
  assert.match(idleWithHistory.presence?.detail ?? '', /Last successful update at 14:04:09\./);

  const idleFresh = checksById(makeInput({ config: configured, discord: connected }));
  assert.equal(idleFresh.presence?.detail, 'Connected. Nothing is shown while nothing plays.');

  const waitingLast = checksById(
    makeInput({
      config: configured,
      discord: { configured: true, connected: false, user: null, error: null, rpcError: null },
      presence: {
        sentInWindow: 0,
        maxUpdates: 5,
        windowMs: 20_100,
        minIntervalMs: 4000,
        lastSentAt: NOW - 30_000,
        nextAllowedAt: null,
        pending: false,
        waitingForConnection: true,
        testActive: false,
        artworkDeferred: false,
      },
    }),
  );
  assert.equal(waitingLast.presence?.headline, 'Waiting for Discord');
  assert.match(waitingLast.presence?.detail ?? '', /as soon as Discord connects\. Last successful update was at 14:04:39\./);
});

test('buildDiagnostics shows when Discord presence is paused from the tray', () => {
  const configured = makeConfig({ discordClientId: '123456789012345678' });
  const connected = { configured: true, connected: true, user: 'ady', error: null, rpcError: null };
  const checks = checksById(
    makeInput({
      config: configured,
      discord: connected,
      spotify: { detected: true, error: null },
      nowPlaying: liveNowPlaying(),
      lyrics: syncedLyrics(12),
      presence: {
        sentInWindow: 0,
        maxUpdates: 5,
        windowMs: 20_100,
        minIntervalMs: 4000,
        lastSentAt: NOW - 5000,
        nextAllowedAt: null,
        pending: false,
        waitingForConnection: false,
        testActive: false,
        artworkDeferred: false,
        paused: true,
      },
    }),
  );
  assert.equal(checks.discord?.tone, 'ok', 'the Discord connection itself is still healthy');
  assert.equal(checks.presence?.tone, 'idle');
  assert.equal(checks.presence?.headline, 'Paused');
  assert.equal(
    checks.presence?.detail,
    'Discord presence is paused from the tray menu. Choose Resume Discord presence there to show your status again.',
  );
});

test('buildDiagnostics reports the three statistics states', () => {
  const off = checksById(makeInput({ statistics: makeStats({ enabled: false }) }));
  assert.equal(off.statistics?.tone, 'idle');
  assert.equal(off.statistics?.headline, 'Off');
  assert.match(off.statistics?.detail ?? '', /Turn on "Record listening statistics"/);

  const unavailable = checksById(
    makeInput({ statistics: makeStats({ available: false, error: 'statistics.db uses schema 99' }) }),
  );
  assert.equal(unavailable.statistics?.tone, 'bad');
  assert.equal(unavailable.statistics?.headline, 'Unavailable');
  assert.equal(unavailable.statistics?.detail, 'statistics.db uses schema 99');

  const unknownError = checksById(makeInput({ statistics: makeStats({ available: false, error: null }) }));
  assert.equal(unknownError.statistics?.detail, 'The statistics database could not be opened.');
});

test('formatListeningTime uses short, friendly units', () => {
  assert.equal(formatListeningTime(0), '0 s');
  assert.equal(formatListeningTime(45_000), '45 s');
  assert.equal(formatListeningTime(59_400), '59 s');
  assert.equal(formatListeningTime(60_000), '1 min');
  assert.equal(formatListeningTime(12 * 60_000 + 20_000), '12 min');
  assert.equal(formatListeningTime(59 * 60_000 + 40_000), '1 h');
  assert.equal(formatListeningTime(80 * 60_000), '1 h 20 min');
  assert.equal(formatListeningTime(2 * 3_600_000), '2 h');
  assert.equal(formatListeningTime(-500), '0 s');
});
