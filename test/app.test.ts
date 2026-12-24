import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { request } from 'node:http';
import { resolve } from 'node:path';
import test, { type TestContext } from 'node:test';
import { LiltApp, type DashboardState } from '../src/app.ts';
import { DEFAULT_CONFIG } from '../src/config.ts';
import { silentLog } from '../src/log.ts';
import { Store } from '../src/store.ts';
import { headerValue, jsonResponse, makeFetchSpy, makeTempDir, sleep, waitFor } from './helpers.ts';

const SPOTIFY_ID = '0123456789abcdef0123456789abcdef';

// The same dashboard files the build bundles into the executable.
const readSource = (relativePath: string) => readFileSync(resolve(import.meta.dirname, '..', relativePath), 'utf8');
const ASSETS = {
  html: readSource('src/ui/dashboard.html'),
  css: readSource('src/ui/dashboard.css'),
  js: readSource('src/ui/dashboard.js'),
  logo: readSource('assets/icon.svg'),
};

const SONG = {
  is_playing: true,
  progress_ms: 10_000,
  currently_playing_type: 'track',
  item: {
    type: 'track',
    id: 't1',
    name: 'Test Song',
    duration_ms: 200_000,
    is_local: false,
    artists: [{ name: 'Test Artist' }],
    album: { name: 'Test Album', images: [{ url: 'https://img.test/cover.jpg', width: 640 }] },
    external_urls: { spotify: 'https://open.spotify.com/track/t1' },
  },
};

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

test('LiltApp serves the dashboard and runs the whole Spotify → lyrics → state flow', async (t: TestContext) => {
  const tmp = makeTempDir('app');
  t.after(tmp.cleanup);

  let playing: 'track' | 'ad' | 'nothing' = 'track';
  let progressMs = 10_000;
  let tokenRequests = 0;
  let spotifyPolls = 0;
  let lyricRequests = 0;

  const { fetchImpl, calls } = makeFetchSpy((url, init) => {
    if (url.origin === 'https://accounts.spotify.com' && url.pathname === '/api/token') {
      tokenRequests++;
      const body = new URLSearchParams(String(init?.body));
      assert.equal(body.get('grant_type'), 'authorization_code');
      assert.equal(body.get('code'), 'test-code');
      return jsonResponse({
        access_token: 'access-token',
        refresh_token: 'refresh-token',
        token_type: 'Bearer',
        expires_in: 3600,
        scope: 'user-read-currently-playing user-read-playback-state',
      });
    }
    if (url.origin === 'https://api.spotify.com' && url.pathname === '/v1/me/player/currently-playing') {
      spotifyPolls++;
      assert.equal(url.searchParams.get('additional_types'), 'track,episode');
      assert.equal(headerValue(init, 'Authorization'), 'Bearer access-token');
      if (playing === 'ad') return jsonResponse({ currently_playing_type: 'ad' });
      if (playing === 'nothing') return new Response(null, { status: 204 });
      return jsonResponse({ ...SONG, progress_ms: progressMs });
    }
    if (url.origin === 'https://lrclib.net' && url.pathname === '/api/get') {
      lyricRequests++;
      assert.equal(url.searchParams.get('track_name'), 'Test Song');
      assert.equal(url.searchParams.get('artist_name'), 'Test Artist');
      return jsonResponse({
        id: 7,
        trackName: 'Test Song',
        artistName: 'Test Artist',
        duration: 200,
        syncedLyrics: '[00:00.00]Intro line\n[00:08.00]First sung line\n[00:30.00]Second sung line',
      });
    }
    throw new Error(`Unexpected request: ${url.href}`);
  });

  const store = new Store(tmp.dir);
  const app = new LiltApp({ store, log: silentLog, assets: ASSETS, port: 0, fetchImpl, pollMs: 40 });
  await app.start();
  t.after(async () => {
    await app.stop();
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

  // --- Initial state ---------------------------------------------------------
  const initial = await getState();
  assert.equal(initial.version, 'dev');
  assert.equal(initial.dataDir, store.dir);
  assert.equal(initial.logPath, store.logPath);
  assert.equal(initial.dashboardUrl, base);
  assert.equal(initial.redirectUri, `${base}/callback`);
  assert.deepEqual(initial.config, DEFAULT_CONFIG);
  assert.deepEqual(initial.spotify, { configured: false, loggedIn: false, connected: false, error: null, needsLogin: false });
  assert.deepEqual(initial.discord, { configured: false, connected: false, user: null, error: null, rpcError: null });
  assert.equal(initial.nowPlaying, null);
  assert.equal(initial.absence, null);
  assert.equal(initial.presence.maxUpdates, 5);
  assert.equal(initial.presence.windowMs, 20_100);
  assert.equal(initial.presence.pending, false);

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

  const saved = await postJson(base, '/api/config', { spotifyClientId: SPOTIFY_ID });
  assert.equal(saved.status, 200);
  const savedState = (await saved.json()) as DashboardState;
  assert.equal(savedState.config.spotifyClientId, SPOTIFY_ID);
  assert.equal(savedState.spotify.configured, true);
  assert.equal(savedState.redirectUri, `${base}/callback`);
  assert.equal(store.loadConfig().spotifyClientId, SPOTIFY_ID);

  // --- Spotify login (PKCE) --------------------------------------------------
  const loginResponse = await fetch(`${base}/api/spotify/login`, { redirect: 'manual' });
  assert.equal(loginResponse.status, 302);
  const authorizeUrl = new URL(loginResponse.headers.get('location') ?? '');
  assert.equal(`${authorizeUrl.origin}${authorizeUrl.pathname}`, 'https://accounts.spotify.com/authorize');
  assert.equal(authorizeUrl.searchParams.get('client_id'), SPOTIFY_ID);
  assert.equal(authorizeUrl.searchParams.get('response_type'), 'code');
  assert.equal(authorizeUrl.searchParams.get('redirect_uri'), `${base}/callback`);
  assert.equal(authorizeUrl.searchParams.get('code_challenge_method'), 'S256');
  assert.equal((authorizeUrl.searchParams.get('code_challenge') ?? '').length, 43);
  assert.equal(authorizeUrl.searchParams.get('scope'), 'user-read-currently-playing user-read-playback-state');
  const loginState = authorizeUrl.searchParams.get('state') ?? '';
  assert.ok(loginState.length >= 20);

  // A second login lets us check the "access denied" path without using up the first state.
  const secondLogin = await fetch(`${base}/api/spotify/login`, { redirect: 'manual' });
  const secondState = new URL(secondLogin.headers.get('location') ?? '').searchParams.get('state') ?? '';
  assert.notEqual(secondState, loginState);
  const denied = await fetch(`${base}/callback?error=access_denied&state=${encodeURIComponent(secondState)}`);
  assert.equal(denied.status, 400);
  assert.match(await denied.text(), /Spotify access was cancelled/);

  const unknownState = await fetch(`${base}/callback?code=test-code&state=not-a-real-state`);
  assert.equal(unknownState.status, 400);
  assert.match(await unknownState.text(), /expired or was already used/);

  const callback = await fetch(`${base}/callback?code=test-code&state=${encodeURIComponent(loginState)}`);
  assert.equal(callback.status, 200);
  assert.match(await callback.text(), /Spotify is connected/);
  assert.equal(store.loadTokens()?.refreshToken, 'refresh-token');
  assert.equal(tokenRequests, 1);

  // Replaying the same callback fails because the state was single-use.
  const replayed = await fetch(`${base}/callback?code=test-code&state=${encodeURIComponent(loginState)}`);
  assert.equal(replayed.status, 400);

  // --- Playback and lyrics ---------------------------------------------------
  await waitFor(
    async () => {
      const state = await getState();
      return state.spotify.connected && state.nowPlaying?.lyrics.status === 'synced';
    },
    'playback and lyrics',
    6000,
  );

  const live = await getState();
  assert.equal(live.spotify.loggedIn, true);
  assert.equal(live.spotify.connected, true);
  assert.equal(live.spotify.error, null);
  assert.equal(live.absence, null);
  assert.ok(live.nowPlaying);
  assert.equal(live.nowPlaying?.track.id, 't1');
  assert.equal(live.nowPlaying?.track.title, 'Test Song');
  assert.equal(live.nowPlaying?.track.artist, 'Test Artist');
  assert.equal(live.nowPlaying?.track.album, 'Test Album');
  assert.equal(live.nowPlaying?.track.artworkUrl, 'https://img.test/cover.jpg');
  assert.equal(live.nowPlaying?.track.url, 'https://open.spotify.com/track/t1');
  assert.equal(live.nowPlaying?.isPlaying, true);
  assert.equal(live.nowPlaying?.durationMs, 200_000);
  assert.ok((live.nowPlaying?.positionMs ?? 0) >= 10_000);
  assert.equal(live.nowPlaying?.lyrics.status, 'synced');
  assert.equal(live.nowPlaying?.lyrics.line, 'First sung line');
  assert.equal(live.nowPlaying?.lyrics.detail, 'Test Song — Test Artist');
  assert.equal(lyricRequests, 1);
  assert.ok(spotifyPolls >= 1);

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
  });
  assert.equal(prefsResponse.status, 200);
  const prefs = (await prefsResponse.json()) as DashboardState;
  assert.deepEqual(prefs.config, {
    discordClientId: '',
    spotifyClientId: SPOTIFY_ID,
    showWhenPaused: false,
    listenButton: false,
    links: false,
    instrumentalText: 'La la',
    lyricDelayMs: 0,
  });
  assert.equal(prefs.nowPlaying?.lyrics.line, 'First sung line');
  assert.deepEqual(store.loadConfig(), prefs.config);

  // --- Ads, silence and coming back -----------------------------------------
  playing = 'ad';
  await waitFor(async () => (await getState()).absence === 'ad', 'ad detected');
  const duringAd = await getState();
  assert.equal(duringAd.nowPlaying, null);

  playing = 'nothing';
  await waitFor(
    async () => {
      const state = await getState();
      return state.absence === 'nothing' && state.nowPlaying === null;
    },
    'silence detected',
  );

  playing = 'track';
  progressMs = 31_000;
  await waitFor(
    async () => (await getState()).nowPlaying?.lyrics.line === 'Second sung line',
    'music to return with cached lyrics',
    6000,
  );
  const back = await getState();
  assert.equal(back.nowPlaying?.track.id, 't1');
  assert.equal(back.absence, null);
  assert.equal(lyricRequests, 1, 'lyrics for the same track are cached');

  // --- Discord tools need an Application ID first ---------------------------
  for (const path of ['/api/presence/test', '/api/discord/reconnect']) {
    const response = await postJson(base, path, {});
    assert.equal(response.status, 400);
    assert.match(await errorFrom(response), /Discord Application ID/);
  }

  // --- Disconnect Spotify ----------------------------------------------------
  const logoutResponse = await postJson(base, '/api/spotify/logout', {});
  assert.equal(logoutResponse.status, 200);
  const loggedOut = (await logoutResponse.json()) as DashboardState;
  assert.equal(loggedOut.spotify.loggedIn, false);
  assert.equal(loggedOut.nowPlaying, null);
  assert.equal(store.loadTokens(), null);

  const pollsAtLogout = spotifyPolls;
  await sleep(160);
  assert.equal(spotifyPolls, pollsAtLogout, 'polling stops after disconnecting');

  // --- Stopping closes the dashboard -----------------------------------------
  await app.stop();
  await assert.rejects(fetch(`${base}/api/state`));
});
