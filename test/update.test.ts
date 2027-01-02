import assert from 'node:assert/strict';
import { createHash, createPublicKey, generateKeyPairSync, sign } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { compareVersions, isNewerVersion, UpdateService, verifyUpdateSignature } from '../src/update.ts';
import { UPDATE_SIGNING_KEY_ID, UPDATE_SIGNING_PUBLIC_KEY } from '../src/updateSigningKey.ts';
import { makeTempDir } from './helpers.ts';

const EXE_BYTES = Buffer.alloc(1_000_123, 7);
const TEST_KEYS = generateKeyPairSync('ed25519');
const TEST_PUBLIC_PEM = TEST_KEYS.publicKey.export({ type: 'spki', format: 'pem' }).toString();
const TEST_KEY_ID = 'test-release-key';

function digest(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function signedManifest(sumsText: string, corrupt = false): string {
  const payload = Buffer.from(corrupt ? `${sumsText}tampered` : sumsText, 'utf8');
  return JSON.stringify({
    version: 1,
    algorithm: 'ed25519',
    keyId: TEST_KEY_ID,
    file: 'SHA256SUMS.txt',
    signature: sign(null, payload, TEST_KEYS.privateKey).toString('base64'),
  });
}

function releasePayload(version: string, exeBytes: Buffer = EXE_BYTES, hash = digest(exeBytes)) {
  return {
    tag_name: `v${version}`,
    name: `Lilt ${version}`,
    html_url: `https://github.com/ady-exe/lilt/releases/tag/v${version}`,
    body: `Release notes for ${version}.`,
    published_at: '2026-12-29T00:00:00Z',
    draft: false,
    prerelease: false,
    assets: [
      { name: 'Lilt.exe', browser_download_url: 'https://downloads.test/Lilt.exe', size: exeBytes.length },
      { name: 'SHA256SUMS.txt', browser_download_url: 'https://downloads.test/SHA256SUMS.txt', size: 75 },
      { name: 'SHA256SUMS.txt.sig', browser_download_url: 'https://downloads.test/SHA256SUMS.txt.sig', size: 260 },
    ],
    _hash: hash,
  };
}

function makeService(
  tmpDir: string,
  version: string,
  release: Record<string, unknown> | null,
  options: { exeBytes?: Buffer; overrideHash?: string; badSignature?: boolean; platform?: NodeJS.Platform } = {},
) {
  const exeBytes = options.exeBytes ?? EXE_BYTES;
  const calls: string[] = [];
  const fetchImpl = (async (input: string | URL | Request) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    calls.push(url);
    if (url === 'https://api.test/latest') {
      if (!release) throw new Error('offline');
      return new Response(JSON.stringify(release), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (url === 'https://downloads.test/SHA256SUMS.txt') {
      const hash = options.overrideHash ?? digest(exeBytes);
      return new Response(`${hash}  Lilt.exe\n`, { status: 200 });
    }
    if (url === 'https://downloads.test/SHA256SUMS.txt.sig') {
      const hash = options.overrideHash ?? digest(exeBytes);
      return new Response(signedManifest(`${hash}  Lilt.exe\n`, options.badSignature), { status: 200 });
    }
    if (url === 'https://downloads.test/Lilt.exe') {
      return new Response(exeBytes, { status: 200, headers: { 'Content-Length': String(exeBytes.length) } });
    }
    return new Response('{}', { status: 404 });
  }) as typeof fetch;
  const service = new UpdateService({
    currentVersion: version,
    downloadDir: join(tmpDir, 'updates'),
    fetchImpl,
    apiUrl: 'https://api.test/latest',
    startupDelayMs: 100_000,
    intervalMs: 100_000,
    autoCheck: () => false,
    publicKeyPem: TEST_PUBLIC_PEM,
    signingKeyId: TEST_KEY_ID,
    platform: options.platform ?? 'win32',
  });
  return { service, calls };
}

test('UpdateService checks releases on Linux but only offers a manual download', async (t: TestContext) => {
  const tmp = makeTempDir('update-linux');
  t.after(tmp.cleanup);
  const { service } = makeService(tmp.dir, '2.2.0', releasePayload('2.3.0'), { platform: 'linux' });
  const state = await service.check(true);
  assert.equal(state.status, 'available');
  assert.equal(state.latestVersion, '2.3.0');
  assert.equal(state.manualOnly, true);
  await assert.rejects(service.download(), /not available on Linux/);

  const windows = makeService(tmp.dir, '2.2.0', releasePayload('2.3.0'), { platform: 'win32' });
  assert.equal((await windows.service.check(true)).manualOnly, false);
});

test('the embedded update signing key is Ed25519 and its id matches the public key', () => {
  const key = createPublicKey(UPDATE_SIGNING_PUBLIC_KEY);
  assert.equal(key.asymmetricKeyType, 'ed25519');
  const der = key.export({ type: 'spki', format: 'der' });
  assert.equal(createHash('sha256').update(der).digest('hex').slice(0, 16), UPDATE_SIGNING_KEY_ID);
});

test('verifyUpdateSignature requires the exact checksum bytes, key id and manifest shape', () => {
  const sums = `${digest(EXE_BYTES)}  Lilt.exe\n`;
  const good = signedManifest(sums);
  assert.equal(verifyUpdateSignature(sums, good, TEST_PUBLIC_PEM, TEST_KEY_ID), true);
  assert.equal(verifyUpdateSignature(`${sums}x`, good, TEST_PUBLIC_PEM, TEST_KEY_ID), false);
  assert.equal(verifyUpdateSignature(sums, good, TEST_PUBLIC_PEM, 'another-key'), false);
  const parsed = JSON.parse(good) as Record<string, unknown>;
  assert.equal(verifyUpdateSignature(sums, JSON.stringify({ ...parsed, file: 'other.txt' }), TEST_PUBLIC_PEM, TEST_KEY_ID), false);
  assert.equal(verifyUpdateSignature(sums, JSON.stringify({ ...parsed, algorithm: 'rsa' }), TEST_PUBLIC_PEM, TEST_KEY_ID), false);
  assert.equal(verifyUpdateSignature(sums, JSON.stringify({ ...parsed, signature: 'not-base64' }), TEST_PUBLIC_PEM, TEST_KEY_ID), false);
  assert.equal(verifyUpdateSignature(sums, 'not json', TEST_PUBLIC_PEM, TEST_KEY_ID), false);
});

test('version comparison understands v-prefixes and each numeric part', () => {
  assert.equal(compareVersions('2.2.0', '2.2.0'), 0);
  assert.equal(compareVersions('v2.2.0', '2.2.0'), 0);
  assert.equal(compareVersions('2.10.0', '2.9.9'), 1);
  assert.equal(compareVersions('2.2.1', '2.2.0'), 1);
  assert.equal(compareVersions('2.2.0', '2.2.1'), -1);
  assert.equal(compareVersions('nonsense', '2.2.0'), 0);
  assert.equal(isNewerVersion('2.3.0', '2.2.0'), true);
  assert.equal(isNewerVersion('2.2.0', '2.2.0'), false);
  assert.equal(isNewerVersion('2.1.9', '2.2.0'), false);
});

test('UpdateService reports when Lilt is up to date or a newer release exists', async (t: TestContext) => {
  const tmp = makeTempDir('update-check');
  t.after(tmp.cleanup);

  const current = makeService(tmp.dir, '2.2.0', releasePayload('2.2.0'));
  let state = await current.service.check(true);
  assert.equal(state.status, 'up-to-date');
  assert.equal(state.latestVersion, '2.2.0');
  assert.equal(state.ready, false);
  assert.equal(state.error, null);
  assert.equal(state.checkedAt !== null, true);
  assert.equal(current.service.getHostState().available, false);

  const newer = makeService(tmp.dir, '2.2.0', releasePayload('2.3.0'));
  state = await newer.service.check(true);
  assert.equal(state.status, 'available');
  assert.equal(state.latestVersion, '2.3.0');
  assert.equal(state.releaseUrl, 'https://github.com/ady-exe/lilt/releases/tag/v2.3.0');
  assert.match(state.notes ?? '', /Release notes for 2\.3\.0/);
  assert.deepEqual(newer.service.getHostState(), {
    available: true,
    version: '2.3.0',
    ready: false,
    installRequested: false,
  });
});

test('UpdateService downloads, verifies and prepares an update; user data is untouched', async (t: TestContext) => {
  const tmp = makeTempDir('update-download');
  t.after(tmp.cleanup);
  const { service, calls } = makeService(tmp.dir, '2.2.0', releasePayload('2.3.0'));
  assert.equal((await service.check(true)).status, 'available');

  // Downloading requires a known newer release.
  const state = await service.download();
  assert.equal(state.status, 'ready');
  assert.equal(state.ready, true);
  assert.equal(state.progress, 100);
  assert.equal(service.getInstallPlan(), null, 'nothing is installed until the user asks');

  const installState = service.requestInstall();
  assert.equal(installState.status, 'installing');
  const readyPlan = service.getInstallPlan();
  assert.ok(readyPlan);
  assert.equal(readyPlan.version, '2.3.0');
  assert.equal(readyPlan.sha256, digest(EXE_BYTES));
  assert.equal(existsSync(readyPlan.file), true);
  assert.deepEqual(readFileSync(readyPlan.file), EXE_BYTES);
  assert.match(readyPlan.file, /Lilt-2\.3\.0\.exe$/);
  assert.equal(service.getHostState().installRequested, true);
  assert.equal(calls.includes('https://downloads.test/SHA256SUMS.txt'), true);
  assert.equal(calls.includes('https://downloads.test/SHA256SUMS.txt.sig'), true);

  // A second install request while installing is harmless.
  assert.equal(service.requestInstall().status, 'installing');

  // The host reports a failed launch: the button comes back with the reason.
  service.cancelInstall('The folder is read-only.');
  assert.equal(service.getState().status, 'ready');
  assert.equal(service.getState().error, 'The folder is read-only.');
  assert.equal(service.getInstallPlan(), null);
});

test('UpdateService refuses a download with the wrong checksum and leaves no file behind', async (t: TestContext) => {
  const tmp = makeTempDir('update-bad-hash');
  t.after(tmp.cleanup);
  const { service } = makeService(tmp.dir, '2.2.0', releasePayload('2.3.0'), {
    overrideHash: '0'.repeat(64),
  });
  assert.equal((await service.check(true)).status, 'available');
  await assert.rejects(service.download(), /did not match its checksum/);
  const state = service.getState();
  assert.equal(state.status, 'error');
  assert.equal(state.ready, false);
  assert.match(state.error ?? '', /checksum/);
  assert.equal(existsSync(join(tmp.dir, 'updates', 'Lilt-2.3.0.exe')), false);
  assert.equal(existsSync(join(tmp.dir, 'updates', 'Lilt-2.3.0.exe.part')), false);
  await assert.rejects(Promise.resolve().then(() => service.requestInstall()), /Download the update first/);
});

test('UpdateService refuses an unsigned or tampered update manifest and leaves no file behind', async (t: TestContext) => {
  const tmp = makeTempDir('update-bad-signature');
  t.after(tmp.cleanup);

  const badSignature = makeService(tmp.dir, '2.2.0', releasePayload('2.3.0'), { badSignature: true });
  assert.equal((await badSignature.service.check(true)).status, 'available');
  await assert.rejects(badSignature.service.download(), /could not be verified as coming from Lilt/);
  assert.equal(existsSync(join(tmp.dir, 'updates', 'Lilt-2.3.0.exe')), false);
  assert.equal(existsSync(join(tmp.dir, 'updates', 'Lilt-2.3.0.exe.part')), false);

  const unsignedPayload = releasePayload('2.3.0');
  unsignedPayload.assets = unsignedPayload.assets.filter((asset) => asset.name !== 'SHA256SUMS.txt.sig');
  const unsigned = makeService(tmp.dir, '2.2.0', unsignedPayload);
  const state = await unsigned.service.check(true);
  assert.equal(state.status, 'error');
  assert.match(state.error ?? '', /no signed update manifest/);
});

test('UpdateService explains network, rate-limit and missing-download problems', async (t: TestContext) => {
  const tmp = makeTempDir('update-errors');
  t.after(tmp.cleanup);

  const offline = makeService(tmp.dir, '2.2.0', null);
  let state = await offline.service.check(true);
  assert.equal(state.status, 'error');
  assert.match(state.error ?? '', /reach GitHub|internet connection/);

  const missingAssets = makeService(tmp.dir, '2.2.0', { ...releasePayload('2.3.0'), assets: [] });
  state = await missingAssets.service.check(true);
  assert.equal(state.status, 'error');
  assert.match(state.error ?? '', /no Windows download/);

  const prerelease = makeService(tmp.dir, '2.2.0', { ...releasePayload('2.3.0'), prerelease: true });
  state = await prerelease.service.check(true);
  assert.equal(state.status, 'error');
  assert.match(state.error ?? '', /No published Lilt release/);

  const limitedFetch = (async () =>
    new Response(JSON.stringify({ message: 'API rate limit exceeded' }), { status: 403 })) as typeof fetch;
  const limited = new UpdateService({
    currentVersion: '2.2.0',
    downloadDir: join(tmp.dir, 'updates'),
    fetchImpl: limitedFetch,
    apiUrl: 'https://api.test/latest',
  });
  state = await limited.check(true);
  assert.equal(state.status, 'error');
  assert.match(state.error ?? '', /GitHub is busy/);

  // A download request before checking, and on an up-to-date install, is rejected clearly.
  const fresh = makeService(tmp.dir, '2.2.0', releasePayload('2.2.0'));
  await assert.rejects(Promise.resolve().then(() => fresh.service.download()), /Check for updates first/);
  await fresh.service.check(true);
  await assert.rejects(Promise.resolve().then(() => fresh.service.download()), /already up to date/);
});
