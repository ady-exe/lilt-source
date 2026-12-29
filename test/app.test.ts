import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createServer, request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { resolve } from 'node:path';
import test, { type TestContext } from 'node:test';
import { LiltApp, type DashboardState } from '../src/app.ts';
import { DEFAULT_CONFIG } from '../src/config.ts';
import type { PlaybackSource, PlaybackSourceHandlers } from '../src/local/player.ts';
import type { SmtcSample } from '../src/local/smtc.ts';
import { Logger, silentLog } from '../src/log.ts';
import { isProcessAlive } from '../src/parent.ts';
import { probeRunningLilt } from '../src/server/server.ts';
import { localDateKey } from '../src/stats.ts';
import { Store } from '../src/store.ts';
import { jsonResponse, makeFetchSpy, makeTempDir, waitFor } from './helpers.ts';

// The same dashboard files the build bundles into the executable.
const readSource = (relativePath: string) => readFileSync(resolve(import.meta.dirname, '..', relativePath), 'utf8');
const ASSETS = {
  html: readSource('src/ui/dashboard.html'),
  css: readSource('src/ui/dashboard.css'),
  js: readSource('src/ui/dashboard.js'),
  logo: readSource('assets/icon.svg'),
};

class FakePlaybackSource implements PlaybackSource {
  handlers: PlaybackSourceHandlers | null = null;
  stopped = false;
  seekCalls: number[] = [];
  seekError: Error | null = null;

  start(handlers: PlaybackSourceHandlers): void {
    this.handlers = handlers;
  }

  stop(): void {
    this.stopped = true;
    this.handlers = null;
  }

  async seek(positionMs: number): Promise<void> {
    this.seekCalls.push(positionMs);
    if (this.seekError) throw this.seekError;
  }

  emit(overrides: Partial<SmtcSample> = {}): void {
    this.handlers?.onSample(
      {
        found: true,
        state: 'playing',
        title: 'Test Song',
        artist: 'Test Artist',
        album: 'Test Album',
        positionMs: 10_000,
        durationMs: 200_000,
        sampledAt: Date.now(),
        ...overrides,
      },
      performance.now(),
    );
  }

  fail(message: string): void {
    this.handlers?.onError(message);
  }
}

function rawGet(port: number, path: string, headers: Record<string, string>): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path, method: 'GET', headers }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk: string) => {
        body += chunk;
      });
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
    });
    req.on('error', reject);
    req.end();
  });
}

async function postJson(base: string, path: string, body: unknown): Promise<Response> {
  return fetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

async function errorFrom(response: Response): Promise<string> {
  const body = (await response.json()) as { error?: string };
  return body.error ?? '';
}

test('LiltApp serves the dashboard and runs the whole Spotify desktop → lyrics → state flow', async (t: TestContext) => {
  const tmp = makeTempDir('app');

  let lyricRequests = 0;
  let artworkRequests = 0;
  let deezerRequests = 0;

  const { fetchImpl } = makeFetchSpy((url) => {
    if (url.origin === 'https://lrclib.net' && url.pathname === '/api/get') {
      lyricRequests++;
      assert.equal(url.searchParams.get('track_name'), 'Test Song');
      assert.equal(url.searchParams.get('artist_name'), 'Test Artist');
      assert.equal(url.searchParams.get('album_name'), 'Test Album');
      assert.equal(url.searchParams.get('duration'), '200');
      return jsonResponse({
        id: 7,
        trackName: 'Test Song',
        artistName: 'Test Artist',
        duration: 200,
        syncedLyrics: '[00:00.00]Intro line\n[00:08.00]First sung line\n[00:30.00]Second sung line',
      });
    }
    if (url.origin === 'https://api.deezer.com' && url.pathname === '/search') {
      deezerRequests++;
      assert.equal(url.searchParams.get('q'), 'Test Song Test Artist');
      // No Deezer match: the app should fall through to the iTunes fallback.
      return jsonResponse({ data: [] });
    }
    if (url.origin === 'https://itunes.apple.com' && url.pathname === '/search') {
      artworkRequests++;
      assert.equal(url.searchParams.get('term'), 'Test Song Test Artist');
      return jsonResponse({
        results: [
          { trackName: 'Test Song (Remix)', artistName: 'Test Artist', artworkUrl100: 'https://img.test/wrong/100x100bb.jpg' },
          { trackName: 'Test Song', artistName: 'Test Artist', artworkUrl100: 'https://img.test/cover/100x100bb.jpg' },
        ],
      });
    }
    throw new Error(`Unexpected request: ${url.href}`);
  });

  const store = new Store(tmp.dir);
  const source = new FakePlaybackSource();
  const app = new LiltApp({ store, log: silentLog, assets: ASSETS, port: 0, fetchImpl, playbackSource: source });
  await app.start();
  t.after(async () => {
    await app.stop();
    tmp.cleanup();
  });

  const base = app.dashboardUrl;
  const port = Number(new URL(base).port);
  const getState = async (): Promise<DashboardState> => {
    const response = await fetch(`${base}/api/state`);
    assert.equal(response.status, 200);
    return (await response.json()) as DashboardState;
  };

  // --- The dashboard files are served locally -------------------------------
  const page = await fetch(`${base}/`);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-type') ?? '', /text\/html/);
  assert.match(page.headers.get('content-security-policy') ?? '', /default-src 'self'/);
  assert.match(await page.text(), /<title>Lilt/);

  const css = await fetch(`${base}/dashboard.css`);
  assert.equal(css.status, 200);
  assert.match(css.headers.get('content-type') ?? '', /text\/css/);
  assert.match(await css.text(), /\.now-main/);

  const script = await fetch(`${base}/dashboard.js`);
  assert.equal(script.status, 200);
  assert.match(script.headers.get('content-type') ?? '', /text\/javascript/);
  assert.match(await script.text(), /'use strict'/);

  const logo = await fetch(`${base}/logo.svg`);
  assert.equal(logo.status, 200);
  assert.match(await logo.text(), /<svg/);

  // Requests with a foreign Host header are refused.
  const foreign = await rawGet(port, '/api/state', { Host: 'evil.example' });
  assert.equal(foreign.status, 403);
  assert.equal(foreign.body, 'Forbidden');
  const local = await rawGet(port, '/api/state', {});
  assert.equal(local.status, 200);

  // The health route identifies this service as Lilt for a second launch.
  const health = await fetch(`${base}/api/health`);
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), { app: 'lilt', version: 'dev' });
  assert.deepEqual(await probeRunningLilt(port), { app: 'lilt', version: 'dev' });

  // The old Spotify login and callback routes are gone.
  const oldLogin = await fetch(`${base}/api/spotify/login`);
  assert.equal(oldLogin.status, 404);
  const oldCallback = await fetch(`${base}/callback?code=abc&state=xyz`);
  assert.equal(oldCallback.status, 404);

  // --- Initial state ---------------------------------------------------------
  const initial = await getState();
  assert.equal(initial.version, 'dev');
  assert.equal(initial.dataDir, store.dir);
  assert.equal(initial.logPath, store.logPath);
  assert.equal(initial.statisticsPath, store.statsPath);
  assert.equal(initial.dashboardUrl, base);
  assert.deepEqual(initial.config, DEFAULT_CONFIG);
  assert.deepEqual(initial.spotify, { detected: false, error: null });
  assert.deepEqual(initial.discord, { configured: false, connected: false, user: null, error: null, rpcError: null });
  assert.equal(initial.nowPlaying, null);
  assert.equal(initial.absence, null);
  assert.equal(initial.presence.maxUpdates, 5);
  assert.equal(initial.presence.windowMs, 20_100);
  assert.equal(initial.presence.minIntervalMs, 4000);
  assert.equal(initial.presence.pending, false);
  assert.equal(initial.presence.artworkDeferred, false);
  assert.equal(initial.presence.paused, false);
  assert.equal('redirectUri' in initial, false);

  // Statistics start enabled by default: a working but empty local database.
  assert.equal(initial.config.statistics, true);
  assert.equal(initial.statistics.enabled, true);
  assert.equal(initial.statistics.available, true);
  assert.equal(initial.statistics.error, null);
  assert.equal(initial.statistics.schemaVersion, 1);
  assert.equal(initial.statistics.totalPlays, 0);
  assert.equal(initial.statistics.totalListenedMs, 0);
  assert.equal(initial.statistics.uniqueArtists, 0);
  assert.equal(initial.statistics.uniqueTracks, 0);
  assert.equal(initial.statistics.firstPlayedAt, null);
  assert.equal(initial.statistics.lastPlayedAt, null);
  assert.deepEqual(initial.statistics.topArtists, []);
  assert.deepEqual(initial.statistics.topTracks, []);
  assert.deepEqual(initial.statistics.history, []);
  assert.equal(initial.statistics.last7Days.length, 7);
  assert.equal(initial.statistics.last7Days[6]?.date, localDateKey(Date.now()), 'the last bar is today');
  assert.ok(initial.statistics.databaseBytes > 0, 'the SQLite file exists in the data folder');

  // Live diagnostics describe the idle, not-yet-configured app.
  assert.equal(initial.diagnostics.dataDir, store.dir);
  assert.equal(initial.diagnostics.logPath, store.logPath);
  assert.deepEqual(initial.diagnostics.recent, []);
  const idleChecks = Object.fromEntries(initial.diagnostics.checks.map((check) => [check.id, check]));
  assert.equal(idleChecks.spotify?.tone, 'idle');
  assert.equal(idleChecks.lyrics?.tone, 'idle');
  assert.equal(idleChecks.discord?.tone, 'idle');
  assert.equal(idleChecks.discord?.headline, 'Not set up');
  assert.equal(idleChecks.presence?.tone, 'idle');
  assert.equal(idleChecks.statistics?.tone, 'ok');
  assert.equal(idleChecks.statistics?.headline, 'Recording locally');

  // With nothing playing the previews use a friendly example song, for every
  // combination of card layout and member-list status text.
  const idlePreviews = initial.discordPreviews;
  const previewLine = "I've been on my own for long enough";
  const previewSong = 'Blinding Lights — The Weeknd';
  for (const layout of ['lyric', 'song'] as const) {
    const lyricFirst = layout === 'lyric';
    for (const statusDisplay of ['song', 'lyric', 'app'] as const) {
      const preview = idlePreviews[layout][statusDisplay];
      assert.equal(preview.example, true);
      assert.equal(preview.statusDisplay, statusDisplay);
      assert.equal(preview.details, lyricFirst ? previewLine : previewSong, `${layout} top line`);
      assert.equal(preview.state, lyricFirst ? previewSong : previewLine, `${layout} bottom line`);
      assert.equal(
        preview.statusLine,
        statusDisplay === 'app' ? 'Lilt' : statusDisplay === 'song' ? previewSong : previewLine,
        `${layout}/${statusDisplay} member-list line`,
      );
      assert.equal(preview.progress, true);
      assert.match(preview.artworkUrl ?? '', /^https:\/\//);
      assert.deepEqual(preview.buttons, [
        { label: 'Listen on Spotify', url: 'https://open.spotify.com/track/0VjIjW4GlUZAMYd2vXMi3b' },
        { label: 'View in GitHub', url: 'https://github.com/ady-exe/lilt' },
      ]);
    }
  }

  // --- Settings validation ---------------------------------------------------
  const wrongType = await fetch(`${base}/api/config`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'discordClientId=123',
  });
  assert.equal(wrongType.status, 400);
  assert.match(await errorFrom(wrongType), /JSON/);

  const tooShort = await postJson(base, '/api/config', { discordClientId: '12345' });
  assert.equal(tooShort.status, 400);
  assert.match(await errorFrom(tooShort), /Discord Application ID/);
  assert.equal((await getState()).config.discordClientId, '');

  const badJson = await fetch(`${base}/api/config`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{ nope',
  });
  assert.equal(badJson.status, 400);
  assert.match(await errorFrom(badJson), /not valid JSON/);

  const unknownPost = await postJson(base, '/api/unknown', {});
  assert.equal(unknownPost.status, 404);
  assert.match(await errorFrom(unknownPost), /Unknown API endpoint/);

  const oldLogout = await postJson(base, '/api/spotify/logout', {});
  assert.equal(oldLogout.status, 404);
  assert.match(await errorFrom(oldLogout), /Unknown API endpoint/);

  const badStatusDisplay = await postJson(base, '/api/config', { statusDisplay: 'banner' });
  assert.equal(badStatusDisplay.status, 400);
  assert.match(await errorFrom(badStatusDisplay), /song, lyric or app/);

  const legacyStatusDisplay = await postJson(base, '/api/config', { statusDisplay: 'details' });
  assert.equal(legacyStatusDisplay.status, 400, 'the API takes the v1.4 content choices, not old field names');
  assert.match(await errorFrom(legacyStatusDisplay), /song, lyric or app/);

  const badCardLayout = await postJson(base, '/api/config', { cardLayout: 'grid' });
  assert.equal(badCardLayout.status, 400);
  assert.match(await errorFrom(badCardLayout), /Card layout must be lyric or song/);
  assert.equal((await getState()).config.cardLayout, 'lyric');

  // --- Seeking input checks before anything plays ---------------------------
  const getSeek = await fetch(`${base}/api/playback/seek`);
  assert.equal(getSeek.status, 405);
  const seekWrongType = await fetch(`${base}/api/playback/seek`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'positionMs=1000',
  });
  assert.equal(seekWrongType.status, 400);
  assert.match(await errorFrom(seekWrongType), /JSON/);
  const seekBadBody = await postJson(base, '/api/playback/seek', { positionMs: '10' });
  assert.equal(seekBadBody.status, 400);
  assert.match(await errorFrom(seekBadBody), /number of milliseconds/);
  const seekNothing = await postJson(base, '/api/playback/seek', { positionMs: 1000 });
  assert.equal(seekNothing.status, 400);
  assert.match(await errorFrom(seekNothing), /Nothing is playing/);
  assert.deepEqual(source.seekCalls, []);

  // --- Playback, artwork and lyrics -----------------------------------------
  source.emit();
  await waitFor(
    async () => {
      const state = await getState();
      return state.spotify.detected && state.nowPlaying?.lyrics.status === 'synced' && state.nowPlaying.track.artworkUrl !== '';
    },
    'playback, artwork and lyrics',
    6000,
  );

  const live = await getState();
  assert.deepEqual(live.spotify, { detected: true, error: null });
  assert.equal(live.absence, null);
  assert.ok(live.nowPlaying);
  assert.equal(live.nowPlaying?.track.id, 'smtc:Test Artist|Test Song');
  assert.equal(live.nowPlaying?.track.kind, 'track');
  assert.equal(live.nowPlaying?.track.title, 'Test Song');
  assert.equal(live.nowPlaying?.track.artist, 'Test Artist');
  assert.equal(live.nowPlaying?.track.album, 'Test Album');
  assert.equal(live.nowPlaying?.track.artworkUrl, 'https://img.test/cover/600x600bb.jpg');
  assert.equal(
    live.nowPlaying?.track.url,
    `https://open.spotify.com/search/${encodeURIComponent('Test Artist Test Song')}`,
    'without a Spotify match the search fallback stays in place',
  );
  assert.equal(live.nowPlaying?.isPlaying, true);
  assert.equal(live.nowPlaying?.durationMs, 200_000);
  assert.ok((live.nowPlaying?.positionMs ?? 0) >= 10_000);
  assert.equal(live.nowPlaying?.lyrics.status, 'synced');
  assert.equal(live.nowPlaying?.lyrics.line, 'First sung line');
  assert.equal(live.nowPlaying?.lyrics.detail, 'Test Song — Test Artist');
  assert.equal(lyricRequests, 1);
  assert.equal(artworkRequests, 1);
  assert.equal(deezerRequests, 2, 'Deezer is asked once for cover art and once for the Spotify page');

  // The previews switch from the sample to the live track and its real art.
  const livePreviews = live.discordPreviews;
  const liveSong = 'Test Song — Test Artist';
  const liveLyric = 'First sung line';
  const liveButtons = [
    {
      label: 'Listen on Spotify',
      url: `https://open.spotify.com/search/${encodeURIComponent('Test Artist Test Song')}`,
    },
    { label: 'View in GitHub', url: 'https://github.com/ady-exe/lilt' },
  ];
  for (const layout of ['lyric', 'song'] as const) {
    const lyricFirst = layout === 'lyric';
    for (const statusDisplay of ['song', 'lyric', 'app'] as const) {
      const preview = livePreviews[layout][statusDisplay];
      assert.equal(preview.example, false);
      assert.equal(preview.details, lyricFirst ? liveLyric : liveSong, `${layout} top line`);
      assert.equal(preview.state, lyricFirst ? liveSong : liveLyric, `${layout} bottom line`);
      assert.equal(
        preview.statusLine,
        statusDisplay === 'app' ? 'Lilt' : statusDisplay === 'song' ? liveSong : liveLyric,
        `${layout}/${statusDisplay} member-list line`,
      );
      assert.equal(preview.artworkUrl, 'https://img.test/cover/600x600bb.jpg');
      assert.equal(preview.progress, true);
      assert.deepEqual(preview.buttons, liveButtons);
    }
  }

  // Diagnostics answer "is it working?" from the live state.
  const liveChecks = Object.fromEntries(live.diagnostics.checks.map((check) => [check.id, check]));
  assert.equal(liveChecks.spotify?.tone, 'ok');
  assert.equal(liveChecks.spotify?.headline, 'Playing');
  assert.equal(liveChecks.spotify?.detail, 'Playing Test Song — Test Artist.');
  assert.equal(liveChecks.lyrics?.tone, 'ok');
  assert.equal(liveChecks.lyrics?.headline, 'Synced lyrics found');
  assert.equal(liveChecks.lyrics?.detail, '3 timed lines matched to Test Song — Test Artist.');
  assert.equal(liveChecks.discord?.tone, 'idle');
  assert.equal(liveChecks.presence?.tone, 'idle');
  assert.equal(liveChecks.statistics?.tone, 'ok');

  // --- Preferences and lyric delay ------------------------------------------
  const delayedResponse = await postJson(base, '/api/config', { lyricDelayMs: 3000 });
  assert.equal(delayedResponse.status, 200);
  const delayed = (await delayedResponse.json()) as DashboardState;
  assert.equal(delayed.config.lyricDelayMs, 3000);
  assert.equal(delayed.nowPlaying?.lyrics.line, 'Intro line', 'a positive delay reads earlier in the timeline');

  const prefsResponse = await postJson(base, '/api/config', {
    lyricDelayMs: 0,
    showWhenPaused: false,
    listenButton: false,
    links: false,
    instrumentalText: 'La la',
    statusDisplay: 'app',
    cardLayout: 'song',
  });
  assert.equal(prefsResponse.status, 200);
  const prefs = (await prefsResponse.json()) as DashboardState;
  assert.deepEqual(prefs.config, {
    discordClientId: '',
    showWhenPaused: false,
    listenButton: false,
    links: false,
    instrumentalText: 'La la',
    lyricDelayMs: 0,
    statusDisplay: 'app',
    cardLayout: 'song',
    statistics: true,
    autoUpdateCheck: true,
    openOnPlay: false,
  });
  assert.equal(prefs.nowPlaying?.lyrics.line, 'First sung line');
  // A song-first card with app-name member status: the card lines follow the
  // layout while the member-list text follows its own choice.
  assert.equal(prefs.discordPreviews.song.app.example, false);
  assert.equal(prefs.discordPreviews.song.app.details, 'Test Song — Test Artist');
  assert.equal(prefs.discordPreviews.song.app.state, 'First sung line');
  assert.equal(prefs.discordPreviews.song.app.statusLine, 'Lilt');
  assert.equal(prefs.discordPreviews.song.lyric.statusLine, 'First sung line');
  assert.equal(prefs.discordPreviews.lyric.song.statusLine, 'Test Song — Test Artist');
  assert.equal(prefs.discordPreviews.lyric.song.details, 'First sung line', 'the other layout keeps the lyric on top');
  const githubOnly = [{ label: 'View in GitHub', url: 'https://github.com/ady-exe/lilt' }];
  for (const layout of ['lyric', 'song'] as const) {
    for (const statusDisplay of ['song', 'lyric', 'app'] as const) {
      assert.deepEqual(
        prefs.discordPreviews[layout][statusDisplay].buttons,
        githubOnly,
        `the preview hides only the disabled Spotify button (${layout}/${statusDisplay})`,
      );
    }
  }
  assert.deepEqual(store.loadConfig(), prefs.config);

  // Further samples of the same song reuse the cached lyrics and artwork.
  source.emit({ positionMs: 12_000 });
  await waitFor(async () => ((await getState()).nowPlaying?.positionMs ?? 0) >= 12_000, 'position update');
  assert.equal((await getState()).nowPlaying?.lyrics.line, 'First sung line');
  assert.equal(lyricRequests, 1);
  assert.equal(artworkRequests, 1);
  assert.equal(deezerRequests, 2);

  // --- Seeking ---------------------------------------------------------------
  for (const bad of [-1, 200_001, 999_999]) {
    const response = await postJson(base, '/api/playback/seek', { positionMs: bad });
    assert.equal(response.status, 400);
    assert.match(await errorFrom(response), /inside the song/);
  }
  assert.deepEqual(source.seekCalls, [], 'out-of-range positions never reach Spotify');

  source.seekError = new Error('Spotify could not move to that point in the song.');
  const failedSeek = await postJson(base, '/api/playback/seek', { positionMs: 40_000 });
  assert.equal(failedSeek.status, 400);
  assert.match(await errorFrom(failedSeek), /Spotify could not move/);
  assert.deepEqual(source.seekCalls, [40_000]);
  const afterFailed = await getState();
  assert.ok((afterFailed.nowPlaying?.positionMs ?? 0) < 30_000, 'a failed seek leaves playback where it was');
  assert.equal(afterFailed.nowPlaying?.lyrics.line, 'First sung line');
  source.seekError = null;

  const seekResponse = await postJson(base, '/api/playback/seek', { positionMs: 31_000 });
  assert.equal(seekResponse.status, 200);
  const sought = (await seekResponse.json()) as DashboardState;
  assert.deepEqual(source.seekCalls, [40_000, 31_000]);
  assert.equal(sought.nowPlaying?.lyrics.line, 'Second sung line', 'the lyric follows the optimistic jump');
  assert.ok((sought.nowPlaying?.positionMs ?? 0) >= 31_000);
  assert.ok((sought.nowPlaying?.positionMs ?? 0) < 33_000);
  assert.equal((await getState()).absence, null);

  // --- Ads, silence and coming back -----------------------------------------
  source.emit({ state: 'ad', title: 'Advertisement', artist: 'Spotify' });
  await waitFor(async () => (await getState()).absence === 'ad', 'ad detected');
  const duringAd = await getState();
  assert.equal(duringAd.nowPlaying, null);
  assert.equal(duringAd.spotify.detected, true, 'Spotify desktop is still there during an ad');
  assert.equal(duringAd.discordPreviews.lyric.lyric.example, true, 'previews fall back to the sample while nothing plays');
  assert.equal(duringAd.discordPreviews.song.lyric.example, true, 'every layout falls back to the sample too');
  const adChecks = Object.fromEntries(duringAd.diagnostics.checks.map((check) => [check.id, check]));
  assert.equal(adChecks.spotify?.headline, 'Ad break');
  assert.equal(adChecks.spotify?.tone, 'warn');
  assert.equal(adChecks.lyrics?.headline, 'Waiting for a song');

  source.emit({ found: false, state: 'none', title: '', artist: '', album: '', positionMs: 0, durationMs: 0, sampledAt: 0 });
  await waitFor(async () => {
    const state = await getState();
    return state.absence === 'nothing' && state.nowPlaying === null && state.spotify.detected === false;
  }, 'silence detected');

  source.emit({ positionMs: 31_000 });
  await waitFor(
    async () => (await getState()).nowPlaying?.lyrics.line === 'Second sung line',
    'music to return with cached lyrics and artwork',
    6000,
  );
  const back = await getState();
  assert.equal(back.nowPlaying?.track.id, 'smtc:Test Artist|Test Song');
  assert.equal(back.nowPlaying?.track.artworkUrl, 'https://img.test/cover/600x600bb.jpg');
  assert.equal(back.absence, null);
  assert.equal(lyricRequests, 1, 'lyrics for the same track are cached');
  assert.equal(artworkRequests, 1, 'artwork for the same track is cached');

  // --- A helper problem clears playback until the next sample ----------------
  source.fail('Windows media lookup stopped. Restarting…');
  await waitFor(async () => (await getState()).spotify.error !== null, 'helper error shown');
  const failed = await getState();
  assert.deepEqual(failed.spotify, { detected: false, error: 'Windows media lookup stopped. Restarting…' });
  assert.equal(failed.nowPlaying, null);
  assert.equal(failed.absence, 'nothing');

  source.emit({ positionMs: 32_000 });
  await waitFor(
    async () => {
      const state = await getState();
      return state.spotify.error === null && state.spotify.detected && state.nowPlaying?.lyrics.line === 'Second sung line';
    },
    'playback recovers after a helper error',
    6000,
  );

  // --- Discord tools need an Application ID first ---------------------------
  for (const path of ['/api/presence/test', '/api/discord/reconnect']) {
    const response = await postJson(base, path, {});
    assert.equal(response.status, 400);
    assert.match(await errorFrom(response), /Discord Application ID/);
  }

  // --- Stopping closes the dashboard and stops the playback source ----------
  await app.stop();
  assert.equal(source.stopped, true);
  await assert.rejects(fetch(`${base}/api/state`));
});

test('LiltApp waits for slower lyrics and still shows the song when lyrics fail', async (t: TestContext) => {
  const tmp = makeTempDir('app-wait');

  const pendingLyrics: Array<() => void> = [];
  const { fetchImpl } = makeFetchSpy((url) => {
    if (url.origin === 'https://lrclib.net' && url.pathname === '/api/get') {
      return new Promise<Response>((resolve) => {
        pendingLyrics.push(() => resolve(jsonResponse({ error: 'no' }, 404)));
      });
    }
    if (url.origin === 'https://lrclib.net') return jsonResponse([], 200);
    if (url.origin === 'https://api.deezer.com') return jsonResponse({ data: [] });
    if (url.origin === 'https://itunes.apple.com') {
      return jsonResponse({ results: [] });
    }
    throw new Error(`Unexpected request: ${url.href}`);
  });

  const store = new Store(tmp.dir);
  const source = new FakePlaybackSource();
  const app = new LiltApp({ store, log: silentLog, assets: ASSETS, port: 0, fetchImpl, playbackSource: source });
  await app.start();
  t.after(async () => {
    await app.stop();
    tmp.cleanup();
  });

  source.emit();
  const base = app.dashboardUrl;
  await waitFor(async () => {
    const state = (await (await fetch(`${base}/api/state`)).json()) as DashboardState;
    return state.nowPlaying?.lyrics.status === 'loading';
  }, 'loading lyrics shown');

  const loading = (await (await fetch(`${base}/api/state`)).json()) as DashboardState;
  assert.equal(loading.nowPlaying?.lyrics.line, 'Finding lyrics…');
  assert.equal(loading.absence, null);

  assert.equal(pendingLyrics.length, 1);
  pendingLyrics[0]?.();
  await waitFor(async () => {
    const state = (await (await fetch(`${base}/api/state`)).json()) as DashboardState;
    return state.nowPlaying?.lyrics.status === 'unavailable';
  }, 'lyrics unavailable shown');

  const unavailable = (await (await fetch(`${base}/api/state`)).json()) as DashboardState;
  assert.equal(unavailable.nowPlaying?.lyrics.line, 'Lyrics not available');
  assert.equal(unavailable.nowPlaying?.track.title, 'Test Song');
  assert.equal(unavailable.nowPlaying?.track.artworkUrl, '');
});

test('LiltApp retries a failed cover art lookup and attaches the art when it recovers', async (t: TestContext) => {
  const tmp = makeTempDir('app-art-retry');

  let deezerCalls = 0;
  let itunesCalls = 0;
  let up = false;
  const { fetchImpl } = makeFetchSpy((url) => {
    if (url.origin === 'https://lrclib.net' && url.pathname === '/api/get') {
      return new Response(null, { status: 404 });
    }
    if (url.origin === 'https://lrclib.net') return jsonResponse([]);
    if (url.origin === 'https://api.deezer.com') {
      deezerCalls++;
      if (!up) return jsonResponse({}, 503);
      return jsonResponse({
        data: [
          {
            title: 'Test Song',
            artist: { name: 'Test Artist' },
            album: { cover_xl: 'https://cdn.test/cover.jpg' },
          },
        ],
      });
    }
    if (url.origin === 'https://itunes.apple.com') {
      itunesCalls++;
      if (!up) return jsonResponse({}, 503);
      return jsonResponse({ results: [] });
    }
    throw new Error(`Unexpected request: ${url.href}`);
  });

  const store = new Store(tmp.dir);
  const source = new FakePlaybackSource();
  const app = new LiltApp({ store, log: silentLog, assets: ASSETS, port: 0, fetchImpl, playbackSource: source });
  await app.start();
  t.after(async () => {
    await app.stop();
    tmp.cleanup();
  });

  source.emit();
  await waitFor(async () => {
    const state = (await (await fetch(`${app.dashboardUrl}/api/state`)).json()) as DashboardState;
    return state.nowPlaying?.track.artworkUrl === '' && deezerCalls === 2 && itunesCalls === 1;
  }, 'initial artwork failure handled');

  up = true;
  await waitFor(
    async () => {
      const state = (await (await fetch(`${app.dashboardUrl}/api/state`)).json()) as DashboardState;
      return state.nowPlaying?.track.artworkUrl === 'https://cdn.test/cover.jpg';
    },
    'artwork retry succeeds',
    8000,
    50,
  );
  const state = (await (await fetch(`${app.dashboardUrl}/api/state`)).json()) as DashboardState;
  assert.equal(deezerCalls, 3, 'the retry succeeded on the first provider');
  assert.equal(itunesCalls, 1, 'the iTunes fallback was not needed on the retry');
  assert.equal(
    state.nowPlaying?.track.url,
    `https://open.spotify.com/search/${encodeURIComponent('Test Artist Test Song')}`,
    'the failed Spotify page lookup leaves the search link in place',
  );
});

test('LiltApp puts the actual Spotify track page on the activity and dashboard when it resolves', async (t: TestContext) => {
  const tmp = makeTempDir('app-track-link');

  const resolvedUrl = 'https://open.spotify.com/track/0VjIjW4GlUZAMYd2vXMi3b';
  let biniLinkCalls = 0;
  const { fetchImpl } = makeFetchSpy((url) => {
    if (url.origin === 'https://lrclib.net' && url.pathname === '/api/get') {
      return new Response(null, { status: 404 });
    }
    if (url.origin === 'https://lrclib.net') return jsonResponse([]);
    if (url.origin === 'https://api.deezer.com' && url.pathname === '/search') {
      return jsonResponse({
        data: [
          {
            id: 908604612,
            title: 'Test Song',
            artist: { name: 'Test Artist' },
            album: { cover_xl: 'https://cdn.test/cover.jpg' },
            isrc: 'USUG11904206',
            duration: 200,
          },
        ],
      });
    }
    if (url.origin === 'https://link.binimum.org' && url.pathname === '/api/v1/isrc/USUG11904206') {
      biniLinkCalls++;
      return jsonResponse({ isrc: 'USUG11904206', spotify: '0VjIjW4GlUZAMYd2vXMi3b' });
    }
    if (url.origin === 'https://itunes.apple.com') return jsonResponse({ results: [] });
    throw new Error(`Unexpected request: ${url.href}`);
  });

  const store = new Store(tmp.dir);
  const source = new FakePlaybackSource();
  const app = new LiltApp({ store, log: silentLog, assets: ASSETS, port: 0, fetchImpl, playbackSource: source });
  await app.start();
  t.after(async () => {
    await app.stop();
    tmp.cleanup();
  });

  source.emit();
  await waitFor(async () => {
    const state = (await (await fetch(`${app.dashboardUrl}/api/state`)).json()) as DashboardState;
    return state.nowPlaying?.track.url === resolvedUrl;
  }, 'the resolved Spotify track page is attached');

  const state = (await (await fetch(`${app.dashboardUrl}/api/state`)).json()) as DashboardState;
  assert.equal(state.nowPlaying?.track.url, resolvedUrl);
  assert.equal(biniLinkCalls, 1);
  const expectedButtons = [
    { label: 'Listen on Spotify', url: resolvedUrl },
    { label: 'View in GitHub', url: 'https://github.com/ady-exe/lilt' },
  ];
  for (const layout of ['lyric', 'song'] as const) {
    for (const statusDisplay of ['song', 'lyric', 'app'] as const) {
      assert.deepEqual(state.discordPreviews[layout][statusDisplay].buttons, expectedButtons);
    }
  }
});

test('LiltApp records local statistics, shows live diagnostics and resets data in three scopes', async (t: TestContext) => {
  const tmp = makeTempDir('app-local-data');
  let clock = new Date(2026, 11, 28, 12, 0, 0, 0).getTime();
  let mono = 1000;
  const { fetchImpl } = makeFetchSpy((url) => {
    if (url.origin === 'https://lrclib.net') return new Response(null, { status: 404 });
    if (url.origin === 'https://api.deezer.com') return jsonResponse({ data: [] });
    if (url.origin === 'https://itunes.apple.com') return jsonResponse({ results: [] });
    throw new Error(`Unexpected request: ${url.href}`);
  });

  const store = new Store(tmp.dir);
  const logger = new Logger(store.logPath, true);
  const source = new FakePlaybackSource();
  const app = new LiltApp({
    store,
    log: logger,
    assets: ASSETS,
    port: 0,
    fetchImpl,
    playbackSource: source,
    nowEpoch: () => clock,
    nowMonotonic: () => mono,
  });
  await app.start();
  t.after(async () => {
    await app.stop();
    tmp.cleanup();
  });

  const base = app.dashboardUrl;
  const getState = async (): Promise<DashboardState> => {
    const response = await fetch(`${base}/api/state`);
    assert.equal(response.status, 200);
    return (await response.json()) as DashboardState;
  };
  const checksOf = (state: DashboardState) =>
    Object.fromEntries(state.diagnostics.checks.map((check) => [check.id, check]));
  const stepPlayback = (fromPositionMs: number, ms: number): void => {
    for (let elapsed = 2000; elapsed <= ms; elapsed += 2000) {
      clock += 2000;
      mono += 2000;
      source.emit({ positionMs: fromPositionMs + elapsed });
    }
  };

  // The data folder marker is written on start, and startup lines are in the log.
  assert.deepEqual(JSON.parse(readFileSync(store.dataVersionPath, 'utf8')), { statisticsSchema: 1 });
  const started = await getState();
  assert.equal(started.statistics.enabled, true);
  assert.equal(started.statistics.available, true);
  assert.equal(started.statistics.totalPlays, 0);
  assert.ok(started.diagnostics.recent.length >= 2);
  assert.ok(started.diagnostics.recent.some((entry) => entry.message.includes('is running. Dashboard:')));
  assert.ok(started.diagnostics.recent.some((entry) => entry.message === `Data folder: ${store.dir}`));

  // Start a song and let it play for ten seconds (in two-second samples).
  const firstPlayStart = clock;
  source.emit({ positionMs: 1000 });
  await waitFor(async () => {
    const state = await getState();
    return state.nowPlaying?.lyrics.status === 'unavailable' && state.nowPlaying.track.title === 'Test Song';
  }, 'the song and its missing lyrics are shown');
  stepPlayback(1000, 10_000);
  let state = await getState();
  assert.equal(state.statistics.totalPlays, 1);
  assert.equal(state.statistics.totalListenedMs, 6000, 'saved at the five-second checkpoint');
  assert.equal(state.statistics.uniqueArtists, 1);
  assert.equal(state.statistics.uniqueTracks, 1);
  assert.equal(state.statistics.firstPlayedAt, firstPlayStart);
  assert.deepEqual(
    state.statistics.history.map((entry) => [entry.title, entry.artist, entry.listenedMs, entry.completed]),
    [['Test Song', 'Test Artist', 6000, false]],
  );
  assert.deepEqual(state.statistics.topArtists, [{ name: 'Test Artist', plays: 1, listenedMs: 6000 }]);
  assert.deepEqual(state.statistics.topTracks, [
    { title: 'Test Song', artist: 'Test Artist', plays: 1, listenedMs: 6000 },
  ]);
  assert.equal(state.statistics.last7Days[6]?.plays, 1);
  assert.equal(state.statistics.last7Days[6]?.date, localDateKey(clock));
  let checks = checksOf(state);
  assert.equal(checks.spotify?.tone, 'ok');
  assert.equal(checks.spotify?.headline, 'Playing');
  assert.equal(checks.lyrics?.tone, 'warn');
  assert.equal(checks.lyrics?.headline, 'No synced lyrics');
  assert.equal(
    checks.lyrics?.detail,
    'No lyrics were found on LRCLIB for Test Song — Test Artist, so Lilt shows the song only.',
  );
  assert.equal(checks.statistics?.tone, 'ok');
  assert.equal(checks.statistics?.detail, '1 play and 6 s saved. New plays are written as they happen.');
  assert.ok(state.diagnostics.recent.some((entry) => entry.message === 'Now playing: Test Artist — Test Song'));

  // An ad finishes the play with the last two seconds included.
  clock += 2000;
  mono += 2000;
  source.emit({ state: 'ad', title: 'Advertisement', artist: 'Spotify' });
  await waitFor(async () => (await getState()).absence === 'ad', 'ad detected');
  state = await getState();
  assert.equal(state.statistics.totalListenedMs, 12_000);
  checks = checksOf(state);
  assert.equal(checks.spotify?.headline, 'Ad break');
  assert.equal(checks.lyrics?.headline, 'Waiting for a song');
  assert.equal(checks.statistics?.detail, '1 play and 12 s saved. New plays are written as they happen.');

  clock += 2000;
  mono += 2000;
  source.emit({ found: false, state: 'none', title: '', artist: '', album: '', positionMs: 0, durationMs: 0, sampledAt: 0 });
  await waitFor(async () => (await getState()).absence === 'nothing', 'silence detected');

  // Turning recording off keeps what was saved and ignores new songs.
  const offResponse = await postJson(base, '/api/config', { statistics: false });
  assert.equal(offResponse.status, 200);
  state = (await offResponse.json()) as DashboardState;
  assert.equal(state.config.statistics, false);
  assert.equal(state.statistics.enabled, false);
  assert.equal(state.statistics.totalPlays, 1);
  assert.equal(checksOf(state).statistics?.tone, 'idle');
  assert.equal(checksOf(state).statistics?.headline, 'Off');

  source.emit({ positionMs: 1000 });
  await waitFor(async () => (await getState()).nowPlaying !== null, 'the ignored song is shown');
  stepPlayback(1000, 10_000);
  state = await getState();
  assert.equal(state.statistics.totalPlays, 1);
  assert.equal(state.statistics.totalListenedMs, 12_000);

  // Turning it back on records a fresh play for the song already playing.
  const onResponse = await postJson(base, '/api/config', { statistics: true });
  assert.equal(onResponse.status, 200);
  clock += 2000;
  mono += 2000;
  source.emit({ positionMs: 13_000 });
  stepPlayback(13_000, 6000);
  state = await getState();
  assert.equal(state.statistics.enabled, true);
  assert.equal(state.statistics.totalPlays, 2);
  assert.equal(state.statistics.totalListenedMs, 18_000);
  assert.equal(state.statistics.history.length, 2);
  assert.equal(state.statistics.history[0]?.listenedMs, 6000);
  assert.equal(state.statistics.history[1]?.listenedMs, 12_000);
  assert.equal(checksOf(state).statistics?.detail, '2 plays and 18 s saved. New plays are written as they happen.');

  // --- Reset validation ------------------------------------------------------
  const badScope = await postJson(base, '/api/data/reset', { scope: 'everything-please' });
  assert.equal(badScope.status, 400);
  assert.match(await errorFrom(badScope), /Choose what to reset/);
  const notObject = await postJson(base, '/api/data/reset', []);
  assert.equal(notObject.status, 400);
  assert.match(await errorFrom(notObject), /JSON object/);
  const getReset = await fetch(`${base}/api/data/reset`);
  assert.equal(getReset.status, 405);
  assert.equal((await getState()).statistics.totalPlays, 2);

  // Settings to check that clearing statistics and logs keeps them.
  const customConfig = {
    showWhenPaused: false,
    listenButton: false,
    links: false,
    instrumentalText: 'La la',
    lyricDelayMs: 500,
    statusDisplay: 'app',
    cardLayout: 'song',
    statistics: true,
  };
  const prefsResponse = await postJson(base, '/api/config', customConfig);
  assert.equal(prefsResponse.status, 200);
  assert.equal(((await prefsResponse.json()) as DashboardState).config.lyricDelayMs, 500);
  const logBefore = readFileSync(store.logPath, 'utf8');
  assert.ok(logBefore.includes('Now playing'));

  // Clear statistics: plays go, settings and logs stay.
  const clearedStats = await postJson(base, '/api/data/reset', { scope: 'statistics' });
  assert.equal(clearedStats.status, 200);
  state = (await clearedStats.json()) as DashboardState;
  assert.equal(state.statistics.totalPlays, 0);
  assert.equal(state.statistics.totalListenedMs, 0);
  assert.deepEqual(state.statistics.history, []);
  assert.deepEqual(state.statistics.topArtists, []);
  assert.deepEqual(state.statistics.topTracks, []);
  assert.equal(state.statistics.available, true);
  assert.equal(state.statistics.enabled, true);
  assert.equal(state.config.showWhenPaused, false);
  assert.equal(state.config.cardLayout, 'song');
  assert.equal(state.config.statusDisplay, 'app');
  assert.equal(state.config.instrumentalText, 'La la');
  assert.equal(state.config.lyricDelayMs, 500);
  assert.equal(state.config.listenButton, false);
  assert.equal(state.config.links, false);
  assert.equal(state.config.statistics, true);
  assert.equal(checksOf(state).statistics?.headline, 'Recording locally');
  assert.equal(
    checksOf(state).statistics?.detail,
    'No plays saved yet. A song counts once it has played for five seconds.',
  );
  assert.equal(state.diagnostics.recent[0]?.message, 'Listening statistics cleared. Settings and logs were kept.');
  assert.ok(readFileSync(store.logPath, 'utf8').length > 0, 'the log file was not cleared');
  assert.equal(store.loadConfig().cardLayout, 'song');

  // Clear logs: the log restarts with the confirmation line; settings and stats stay.
  const clearedLogs = await postJson(base, '/api/data/reset', { scope: 'logs' });
  assert.equal(clearedLogs.status, 200);
  state = (await clearedLogs.json()) as DashboardState;
  assert.equal(state.config.cardLayout, 'song');
  assert.equal(state.statistics.available, true);
  assert.equal(state.diagnostics.recent.length, 1);
  assert.equal(state.diagnostics.recent[0]?.message, 'Logs cleared. Settings and statistics were kept.');
  const logLinesAfterClear = readFileSync(store.logPath, 'utf8').trim().split('\n');
  assert.equal(logLinesAfterClear.length, 1);
  assert.match(logLinesAfterClear[0] ?? '', /Logs cleared\. Settings and statistics were kept\.$/);

  // Record one more play, then reset everything back to a fresh install.
  clock += 2000;
  mono += 2000;
  source.emit({ positionMs: 20_000 });
  stepPlayback(20_000, 6000);
  assert.equal((await getState()).statistics.totalPlays, 1);

  const resetAll = await postJson(base, '/api/data/reset', { scope: 'everything' });
  assert.equal(resetAll.status, 200);
  state = (await resetAll.json()) as DashboardState;
  assert.deepEqual(state.config, DEFAULT_CONFIG);
  assert.deepEqual(store.loadConfig(), DEFAULT_CONFIG);
  assert.equal(state.statistics.totalPlays, 0);
  assert.equal(state.statistics.totalListenedMs, 0);
  assert.deepEqual(state.statistics.history, []);
  assert.equal(state.statistics.enabled, true);
  assert.equal(state.statistics.available, true);
  assert.equal(state.statistics.schemaVersion, 1);
  assert.deepEqual(state.diagnostics.recent.map((entry) => entry.message), [
    'All local data was reset. Settings are back to defaults and statistics are recording again.',
  ]);
  const logLinesAfterReset = readFileSync(store.logPath, 'utf8').trim().split('\n');
  assert.equal(logLinesAfterReset.length, 1);
  assert.match(logLinesAfterReset[0] ?? '', /All local data was reset\./);
  checks = checksOf(state);
  assert.equal(
    checks.statistics?.detail,
    'No plays saved yet. A song counts once it has played for five seconds.',
  );
  assert.equal(checks.discord?.headline, 'Not set up');
  assert.deepEqual(JSON.parse(readFileSync(store.dataVersionPath, 'utf8')), { statisticsSchema: 1 });

  // A fresh play after the reset is counted again.
  clock += 2000;
  mono += 2000;
  source.emit({ positionMs: 27_000 });
  stepPlayback(27_000, 6000);
  assert.equal((await getState()).statistics.totalPlays, 1);
});

test('LiltApp opens statistics only when it starts, so a second launch never touches the database', async (t: TestContext) => {
  const tmp = makeTempDir('app-second-launch');
  const store = new Store(tmp.dir);
  const source = new FakePlaybackSource();
  const app = new LiltApp({ store, log: silentLog, assets: ASSETS, port: 0, playbackSource: source });

  // Constructing the app (as a second launch does before probing the port)
  // must not create or recover anything in the data folder.
  assert.equal(existsSync(store.statsPath), false, 'constructing LiltApp leaves statistics.db alone');
  assert.equal(existsSync(store.dataVersionPath), false, 'no data marker before start');

  await app.start();
  t.after(async () => {
    await app.stop();
    tmp.cleanup();
  });
  assert.equal(existsSync(store.statsPath), true, 'starting Lilt opens the statistics database');
  assert.deepEqual(JSON.parse(readFileSync(store.dataVersionPath, 'utf8')), { statisticsSchema: 1 });
});

test('LiltApp pauses Discord presence from the tray and accepts a clean quit request', async (t: TestContext) => {
  const tmp = makeTempDir('app-tray');
  let quitCalls = 0;
  const { fetchImpl } = makeFetchSpy((url) => {
    if (url.origin === 'https://lrclib.net') return new Response(null, { status: 404 });
    if (url.origin === 'https://api.deezer.com') return jsonResponse({ data: [] });
    if (url.origin === 'https://itunes.apple.com') return jsonResponse({ results: [] });
    throw new Error(`Unexpected request: ${url.href}`);
  });
  const store = new Store(tmp.dir);
  const logger = new Logger(store.logPath, true);
  const source = new FakePlaybackSource();
  const app = new LiltApp({
    store,
    log: logger,
    assets: ASSETS,
    port: 0,
    fetchImpl,
    playbackSource: source,
    onQuitRequested: () => {
      quitCalls++;
    },
  });
  await app.start();
  t.after(async () => {
    await app.stop();
    tmp.cleanup();
  });
  const base = app.dashboardUrl;
  const getState = async (): Promise<DashboardState> => (await (await fetch(`${base}/api/state`)).json()) as DashboardState;

  // --- Presence pause toggle -------------------------------------------------
  assert.equal((await getState()).presence.paused, false);
  const pauseResponse = await postJson(base, '/api/presence/pause', { paused: true });
  assert.equal(pauseResponse.status, 200);
  let state = (await pauseResponse.json()) as DashboardState;
  assert.equal(state.presence.paused, true);
  assert.equal(state.config.statistics, true, 'pausing presence does not touch saved settings');
  assert.equal((await getState()).presence.paused, true);
  assert.equal(logger.recent(1)[0]?.message, 'Discord presence paused from the desktop tray.');

  const resumeResponse = await postJson(base, '/api/presence/pause', { paused: false });
  assert.equal(resumeResponse.status, 200);
  state = (await resumeResponse.json()) as DashboardState;
  assert.equal(state.presence.paused, false);
  assert.equal(logger.recent(1)[0]?.message, 'Discord presence resumed from the desktop tray.');

  const badPause = await postJson(base, '/api/presence/pause', { paused: 'yes' });
  assert.equal(badPause.status, 400);
  assert.match(await errorFrom(badPause), /true or false/);
  const missingPause = await postJson(base, '/api/presence/pause', {});
  assert.equal(missingPause.status, 400);
  assert.match(await errorFrom(missingPause), /true or false/);
  const arrayPause = await postJson(base, '/api/presence/pause', []);
  assert.equal(arrayPause.status, 400);
  assert.match(await errorFrom(arrayPause), /JSON object/);
  assert.equal((await fetch(`${base}/api/presence/pause`)).status, 405);
  const wrongTypePause = await fetch(`${base}/api/presence/pause`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'paused=true',
  });
  assert.equal(wrongTypePause.status, 400);
  assert.match(await errorFrom(wrongTypePause), /JSON/);

  // --- Clean quit request ----------------------------------------------------
  assert.equal((await fetch(`${base}/api/app/quit`)).status, 405);
  const quitResponse = await fetch(`${base}/api/app/quit`, { method: 'POST' });
  assert.equal(quitResponse.status, 200);
  assert.deepEqual(await quitResponse.json(), { ok: true });
  await waitFor(() => quitCalls === 1, 'quit callback runs on the next turn');
  assert.equal(logger.recent(1)[0]?.message, 'Quit requested from the desktop app.');
  // The callback owns stopping; this spy leaves the server up so the state is still readable.
  assert.equal((await getState()).version, 'dev');
});

test('isProcessAlive recognises the current process and rejects invalid ids', () => {
  assert.equal(isProcessAlive(process.pid), true);
  assert.equal(isProcessAlive(0), false);
  assert.equal(isProcessAlive(-10), false);
  assert.equal(isProcessAlive(1.5), false);
  assert.equal(isProcessAlive(Number.NaN), false);
});

test('probeRunningLilt only trusts a service that identifies itself as Lilt', async (t) => {
  const jsonServer = createServer((request, response) => {
    if (request.url === '/api/health') {
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ app: 'something-else', version: '1.0.0' }));
      return;
    }
    response.writeHead(404);
    response.end();
  });
  await new Promise<void>((resolveListen) => jsonServer.listen(0, '127.0.0.1', resolveListen));
  t.after(() => {
    jsonServer.closeAllConnections();
    jsonServer.close();
  });
  const otherPort = (jsonServer.address() as AddressInfo).port;

  // Another program answering on the port is not mistaken for Lilt.
  assert.equal(await probeRunningLilt(otherPort), null);

  // A service that never answers in time is not mistaken for Lilt either.
  const silentServer = createServer(() => {});
  await new Promise<void>((resolveListen) => silentServer.listen(0, '127.0.0.1', resolveListen));
  t.after(() => {
    silentServer.closeAllConnections();
    silentServer.close();
  });
  const silentPort = (silentServer.address() as AddressInfo).port;
  assert.equal(await probeRunningLilt(silentPort, 50), null);

  // A port with nothing listening (or an invalid port) is not Lilt.
  const closedServer = createServer();
  await new Promise<void>((resolveListen) => closedServer.listen(0, '127.0.0.1', resolveListen));
  const closedPort = (closedServer.address() as AddressInfo).port;
  await new Promise<void>((resolveClose) => closedServer.close(() => resolveClose()));
  assert.equal(await probeRunningLilt(closedPort), null);
  assert.equal(await probeRunningLilt(0), null);
  assert.equal(await probeRunningLilt(70_000), null);
});
