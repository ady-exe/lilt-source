// Smoke test for an unpacked Linux package: starts the real packaged binary,
// checks the local dashboard API, then stops it with `lilt --stop`.
// Usage: node test/linux/package-smoke.mjs /path/to/lilt-linux-x64
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

if (process.platform !== 'linux') {
  console.log('Linux package smoke test skipped: not Linux.');
  process.exit(0);
}
const dir = resolve(process.argv[2] ?? '');
if (!dir) {
  console.error('Usage: node test/linux/package-smoke.mjs <unpacked-package-dir>');
  process.exit(1);
}
const launcher = join(dir, 'lilt');
const port = 44071;
const base = mkdtempSync(join(tmpdir(), 'lilt-linux-smoke-'));
const env = {
  ...process.env,
  LILT_DATA_DIR: join(base, 'data'),
  LILT_BACKUP_DIR: join(base, 'backups'),
  LILT_PORT: String(port),
  HOME: join(base, 'home'),
  XDG_CONFIG_HOME: join(base, 'home', '.config'),
};
delete env.LILT_MEDIA_HELPER;
const sleep = (ms) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms));

const version = spawnSync(launcher, ['--version'], { env, encoding: 'utf8', timeout: 15_000 });
assert.equal(version.status, 0, version.stderr);
assert.match(version.stdout, /^Lilt \d+\.\d+\.\d+/);

const host = spawn(launcher, ['--no-open'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
let output = '';
host.stdout.setEncoding('utf8');
host.stderr.setEncoding('utf8');
host.stdout.on('data', (chunk) => { output += chunk; });
host.stderr.on('data', (chunk) => { output += chunk; });
try {
  let health = null;
  for (let i = 0; i < 120; i++) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/api/health`);
      if (response.ok) {
        health = await response.json();
        break;
      }
    } catch {
      // still starting
    }
    await sleep(250);
  }
  assert.ok(health, `packaged Lilt did not start. Output:\n${output}`);
  assert.equal(health.app, 'lilt');
  assert.match(health.version, /^\d+\.\d+\.\d+/);

  const state = await (await fetch(`http://127.0.0.1:${port}/api/state`)).json();
  assert.equal(state.platform, 'linux');
  assert.equal(state.update.manualOnly, true);
  assert.equal(state.startup.available, true);
  assert.equal(state.startup.enabled, false);
  assert.equal(typeof state.dashboardUrl, 'string');
  assert.equal(typeof state.diagnostics, 'object');

  const doctor = spawnSync(launcher, ['--doctor'], { env, encoding: 'utf8', timeout: 15_000 });
  assert.equal(doctor.status, 0, `lilt --doctor failed:\n${doctor.stdout}\n${doctor.stderr}`);
  assert.match(doctor.stdout, /^\[ok\] Linux media helper:/m);
  assert.match(doctor.stdout, /^\[ok\] D-Bus session:/m);
  assert.match(doctor.stdout, /^\[warn\] Spotify MPRIS:/m);
  assert.match(doctor.stdout, /^\[warn\] Discord IPC:/m);

  const stopped = spawnSync(launcher, ['--stop'], { env, encoding: 'utf8', timeout: 15_000 });
  assert.equal(stopped.status, 0, `lilt --stop failed:\n${stopped.stdout}\n${stopped.stderr}`);
  for (let i = 0; i < 60 && host.exitCode === null; i++) await sleep(100);
  assert.notEqual(host.exitCode, null, 'packaged Lilt did not exit after lilt --stop');
  console.log(`Linux package smoke test passed (Lilt ${health.version}).`);
} finally {
  if (host.exitCode === null) {
    try {
      host.kill('SIGTERM');
    } catch {
      // ignore
    }
  }
  rmSync(base, { recursive: true, force: true });
}
