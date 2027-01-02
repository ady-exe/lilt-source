import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test, { type TestContext } from 'node:test';
import { LiltApp, type DashboardState, type HostState } from '../src/app.ts';
import type { PlaybackSource, PlaybackSourceHandlers } from '../src/local/player.ts';
import type { SmtcSample } from '../src/local/smtc.ts';
import { silentLog } from '../src/log.ts';
import type { StartupSetting, StartupStatus } from '../src/startup.ts';
import { Store } from '../src/store.ts';
import { UpdateService } from '../src/update.ts';
import type { PlaybackAction } from '../src/types.ts';
import { makeTempDir, waitFor } from './helpers.ts';

const readSource = (relativePath: string) => readFileSync(resolve(import.meta.dirname, '..', relativePath), 'utf8');
const ASSETS = {
  html: readSource('src/ui/dashboard.html'),
  css: readSource('src/ui/dashboard.css'),
  js: readSource('src/ui/dashboard.js'),
  logo: readSource('assets/icon.svg'),
};

class FeatureSource implements PlaybackSource {
  handlers: PlaybackSourceHandlers | null = null;
  starts = 0;
  stops = 0;
  seeks: number[] = [];
  controls: PlaybackAction[] = [];
  rejectControls = false;

  start(handlers: PlaybackSourceHandlers): void {
    this.starts++;
    this.handlers = handlers;
  }

  stop(): void {
    this.stops++;
    this.handlers = null;
  }

  async seek(positionMs: number): Promise<void> {
    this.seeks.push(positionMs);
  }

  async control(action: PlaybackAction): Promise<void> {
    this.controls.push(action);
    if (this.rejectControls) throw new Error('Spotify is not open in the desktop app.');
  }

  emit(overrides: Partial<SmtcSample> = {}): void {
    const sample: SmtcSample = {
      found: true,
      state: 'playing',
      title: 'Test Song',
      artist: 'Test Artist',
      album: 'Test Album',
      positionMs: 5000,
      durationMs: 200_000,
      sampledAt: Date.now(),
      controls: { playPause: true, next: true, previous: true, seek: true },
      ...overrides,
    };
    this.handlers?.onSample(sample, performance.now());
  }
}

function fakeStartup(initial: StartupStatus) {
  let status = { ...initial };
  const calls: boolean[] = [];
  const startup = {
    getStatus: () => ({ ...status }),
    setEnabled: (enabled: boolean) => {
      calls.push(enabled);
      status = { available: status.available, enabled: status.available && enabled };
      return { ...status };
    },
  };
  return { startup: startup as unknown as StartupSetting, get: () => status, calls };
}

function makeUpdateService(tmpDir: string, exeBytes: Buffer) {
  const hash = createHash('sha256').update(exeBytes).digest('hex');
  const keys = generateKeyPairSync('ed25519');
  const publicKeyPem = keys.publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const keyId = 'app-test-key';
  const sums = `${hash}  Lilt.exe\n`;
  const signature = JSON.stringify({
    version: 1,
    algorithm: 'ed25519',
    keyId,
    file: 'SHA256SUMS.txt',
    signature: sign(null, Buffer.from(sums, 'utf8'), keys.privateKey).toString('base64'),
  });
  const release = {
    tag_name: 'v2.3.0',
    name: 'Lilt 2.3.0',
    html_url: 'https://github.com/ady-exe/lilt/releases/tag/v2.3.0',
    body: 'Notes',
    published_at: '2026-12-29T00:00:00Z',
    assets: [
      { name: 'Lilt.exe', browser_download_url: 'https://downloads.test/Lilt.exe', size: exeBytes.length },
      { name: 'SHA256SUMS.txt', browser_download_url: 'https://downloads.test/SHA256SUMS.txt', size: 75 },
      { name: 'SHA256SUMS.txt.sig', browser_download_url: 'https://downloads.test/SHA256SUMS.txt.sig', size: 260 },
    ],
  };
  const fetchImpl = (async (input: string | URL | Request) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url === 'https://api.test/latest') return new Response(JSON.stringify(release), { status: 200 });
    if (url === 'https://downloads.test/SHA256SUMS.txt') return new Response(sums, { status: 200 });
    if (url === 'https://downloads.test/SHA256SUMS.txt.sig') return new Response(signature, { status: 200 });
    if (url === 'https://downloads.test/Lilt.exe') return new Response(exeBytes, { status: 200 });
    return new Response('{}', { status: 404 });
  }) as typeof fetch;
  return new UpdateService({
    currentVersion: '2.2.0',
    downloadDir: resolve(tmpDir, 'updates'),
    fetchImpl,
    apiUrl: 'https://api.test/latest',
    autoCheck: () => false,
    publicKeyPem,
    signingKeyId: keyId,
    // This fixture drives the Windows in-app updater flow; Linux only checks.
    platform: 'win32',
  });
}

async function post(base: string, path: string, body?: unknown): Promise<Response> {
  return fetch(`${base}${path}`, {
    method: 'POST',
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

test('Settings, playback controls, host state and the in-app updater work through the local API', async (t: TestContext) => {
  const tmp = makeTempDir('app-features');
  const store = new Store(tmp.dir);
  const source = new FeatureSource();
  const startup = fakeStartup({ available: true, enabled: false });
  const exeBytes = Buffer.alloc(1_000_100, 3);
  const updates = makeUpdateService(tmp.dir, exeBytes);
  let quitCallbacks = 0;
  const previousHosted = process.env.LILT_HOSTED;
  process.env.LILT_HOSTED = '1';
  const app = new LiltApp({
    store,
    log: silentLog,
    assets: ASSETS,
    port: 0,
    playbackSource: source,
    updates,
    startup: startup.startup,
    onQuitRequested: () => {
      quitCallbacks++;
    },
  });
  await app.start();
  t.after(async () => {
    await app.stop();
    if (previousHosted === undefined) delete process.env.LILT_HOSTED;
    else process.env.LILT_HOSTED = previousHosted;
    tmp.cleanup();
  });
  const base = app.dashboardUrl;
  const getState = async (): Promise<DashboardState> => (await (await fetch(`${base}/api/state`)).json()) as DashboardState;
  const getHost = async (): Promise<HostState> => (await (await fetch(`${base}/api/host`)).json()) as HostState;

  let state = await getState();
  assert.equal(state.version, 'dev', 'unbundled tests run the development version marker');
  assert.equal(state.backupDir, store.backupDir);
  assert.deepEqual(state.startup, { available: true, enabled: false });
  assert.equal(state.update.status, 'idle');
  assert.equal(state.update.currentVersion, '2.2.0');

  // Start with Windows: the same entry the tray menu uses.
  let response = await post(base, '/api/startup', { enabled: true });
  assert.equal(response.status, 200);
  state = (await response.json()) as DashboardState;
  assert.deepEqual(state.startup, { available: true, enabled: true });
  assert.deepEqual(startup.calls, [true]);
  assert.equal((await post(base, '/api/startup', { enabled: 'yes' })).status, 400);

  // Playback controls use Spotify's media session and report availability to the UI.
  source.emit();
  await waitFor(async () => (await getState()).nowPlaying?.controls?.next === true, 'controls appear on now playing');
  state = await getState();
  assert.deepEqual(state.nowPlaying?.controls, { playPause: true, next: true, previous: true, seek: true });
  assert.equal(state.nowPlaying?.isPlaying, true);

  response = await post(base, '/api/playback/control', { action: 'playPause' });
  assert.equal(response.status, 200);
  response = await post(base, '/api/playback/control', { action: 'next' });
  assert.equal(response.status, 200);
  response = await post(base, '/api/playback/control', { action: 'previous' });
  assert.equal(response.status, 200);
  assert.deepEqual(source.controls, ['playPause', 'next', 'previous']);
  assert.equal((await post(base, '/api/playback/control', { action: 'rewind' })).status, 400);

  source.rejectControls = true;
  response = await post(base, '/api/playback/control', { action: 'next' });
  assert.equal(response.status, 400);
  assert.match(((await response.json()) as { error: string }).error, /Spotify is not open/);
  source.rejectControls = false;

  // A seek still works and now playing carries the transport controls.
  response = await post(base, '/api/playback/seek', { positionMs: 40_000 });
  assert.equal(response.status, 200);
  assert.deepEqual(source.seeks, [40_000]);
  state = await getState();
  assert.ok((state.nowPlaying?.positionMs ?? 0) >= 40_000);

  // Reconnecting Spotify starts the helper again without losing playback state or data.
  const startsBefore = source.starts;
  response = await post(base, '/api/spotify/reconnect');
  assert.equal(response.status, 200);
  assert.equal(source.starts, startsBefore + 1);
  assert.ok(source.stops >= 1);

  // Pause/resume presence is reflected in the host snapshot and in the tray menu.
  response = await post(base, '/api/presence/pause', { paused: true });
  assert.equal(response.status, 200);
  assert.equal((await getHost()).presencePaused, true);
  response = await post(base, '/api/presence/pause', { paused: false });
  assert.equal(response.status, 200);
  const host = await getHost();
  assert.equal(host.presencePaused, false);
  assert.equal(host.playing, true);
  assert.equal(host.title, 'Test Song');
  assert.equal(host.artist, 'Test Artist');
  assert.equal(host.version, 'dev');
  assert.equal(host.openOnPlay, false);

  // The host snapshot also carries position, controls, artwork and the
  // mini-player / notification / shortcut settings the native widgets need.
  assert.ok(host.durationMs > 0);
  assert.ok(host.positionMs >= 0);
  assert.equal(host.controls.playPause, true);
  assert.equal(host.miniPlayer, false);
  assert.equal(host.notifyTrackChange, false);
  assert.equal(host.accent, 'coral');
  assert.deepEqual(host.shortcuts, { playPause: '', next: '', previous: '', toggleWindow: '', togglePresence: '' });

  response = await post(base, '/api/config', {
    miniPlayer: true,
    notifyTrackChange: true,
    accent: 'sky',
    density: 'compact',
    animateArtwork: false,
    reducedMotion: true,
  });
  assert.equal(response.status, 200);
  let configuredHost = await getHost();
  assert.equal(configuredHost.miniPlayer, true);
  assert.equal(configuredHost.notifyTrackChange, true);
  assert.equal(configuredHost.accent, 'sky', 'the native widgets follow the Customize accent');
  const configured = (await getState()).config;
  assert.equal(configured.accent, 'sky');
  assert.equal(configured.density, 'compact');
  assert.equal(configured.animateArtwork, false);
  assert.equal(configured.reducedMotion, true);

  // A partial shortcuts patch merges with the saved shortcuts...
  response = await post(base, '/api/config', { shortcuts: { playPause: 'Ctrl+Alt+Space' } });
  assert.equal(response.status, 200);
  assert.deepEqual((await getState()).config.shortcuts, {
    playPause: 'Ctrl+Alt+Space',
    next: '',
    previous: '',
    toggleWindow: '',
    togglePresence: '',
  });
  assert.equal((await getHost()).shortcuts.playPause, 'Ctrl+Alt+Space');
  // ...but a combo already used by another action is rejected and nothing changes.
  response = await post(base, '/api/config', { shortcuts: { next: 'Ctrl+Alt+Space' } });
  assert.equal(response.status, 400);
  assert.match(((await response.json()) as { error: string }).error, /only be used for one action/);
  assert.equal((await getState()).config.shortcuts.next, '');
  response = await post(base, '/api/config', { shortcuts: { next: 'Ctrl+Alt+K', previous: 'Ctrl+Alt+K' } });
  assert.equal(response.status, 400);
  assert.equal((await getState()).config.shortcuts.next, '');
  assert.equal((await getState()).config.shortcuts.previous, '');

  // Turning the optional features back off leaves the default host snapshot clean.
  response = await post(base, '/api/config', { miniPlayer: false, notifyTrackChange: false, shortcuts: { playPause: '' } });
  assert.equal(response.status, 200);
  configuredHost = await getHost();
  assert.equal(configuredHost.miniPlayer, false);
  assert.equal(configuredHost.notifyTrackChange, false);
  assert.equal(configuredHost.shortcuts.playPause, '');

  // In-app updater: check, download, install plan, cancel, install again.
  response = await post(base, '/api/update/check');
  assert.equal(response.status, 200);
  state = (await response.json()) as DashboardState;
  assert.equal(state.update.status, 'available');
  assert.equal(state.update.latestVersion, '2.3.0');
  assert.equal((await fetch(`${base}/api/update/plan`)).status, 404);

  response = await post(base, '/api/update/download');
  assert.equal(response.status, 200);
  state = (await response.json()) as DashboardState;
  assert.equal(state.update.status, 'ready');
  assert.equal(state.update.ready, true);
  assert.equal((await getHost()).update.ready, true);
  assert.equal((await fetch(`${base}/api/update/plan`)).status, 404, 'the plan is only exposed after Install is requested');

  response = await post(base, '/api/update/install');
  assert.equal(response.status, 200);
  state = (await response.json()) as DashboardState;
  assert.equal(state.update.status, 'installing');
  assert.equal((await getHost()).update.installRequested, true);
  const planResponse = await fetch(`${base}/api/update/plan`);
  assert.equal(planResponse.status, 200);
  const plan = (await planResponse.json()) as { version: string; file: string; sha256: string };
  assert.equal(plan.version, '2.3.0');
  assert.equal(plan.sha256, createHash('sha256').update(exeBytes).digest('hex'));
  assert.equal(readFileSync(plan.file).length, exeBytes.length);

  response = await post(base, '/api/update/cancel-install', { error: 'The updater did not start.' });
  assert.equal(response.status, 200);
  state = (await response.json()) as DashboardState;
  assert.equal(state.update.status, 'ready');
  assert.equal(state.update.error, 'The updater did not start.');
  assert.equal((await getHost()).update.installRequested, false);
  assert.equal((await fetch(`${base}/api/update/plan`)).status, 404);

  // Installing does not touch the user's data folder.
  await post(base, '/api/update/install');
  assert.equal((await fetch(`${base}/api/update/plan`)).status, 200);
  assert.equal(store.loadConfig().discordClientId, '');
  assert.equal(store.statsPath.startsWith(store.dir), true);

  // The dashboard asks the host to quit; /api/app/stop is the host's own stop call.
  response = await post(base, '/api/app/quit', {});
  assert.equal(response.status, 200);
  assert.equal(quitCallbacks, 0, 'the hosted service waits for the tray host to shut everything down');
  assert.equal((await getHost()).quitRequested, true);

  // Other settings the Settings tab edits.
  response = await post(base, '/api/config', { autoUpdateCheck: false, openOnPlay: true });
  assert.equal(response.status, 200);
  state = (await response.json()) as DashboardState;
  assert.equal(state.config.autoUpdateCheck, false);
  assert.equal(state.config.openOnPlay, true);
  assert.equal((await getHost()).openOnPlay, true);

  response = await post(base, '/api/app/stop', {});
  assert.equal(response.status, 200);
  await waitFor(() => quitCallbacks === 1, 'the host stop endpoint ends the service');
});
