// Linux installer/uninstaller integration test against an unpacked package.
// Runs install.sh under a temporary HOME, starts the installed launcher,
// toggles XDG autostart, stops it, uninstalls and checks that user data stays.
// Usage: dbus-run-session -- node test/linux/install-test.mjs /path/to/lilt-linux-x64
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

if (process.platform !== 'linux') {
  console.log('Linux install test skipped: not Linux.');
  process.exit(0);
}
if (!process.env.DBUS_SESSION_BUS_ADDRESS) {
  console.error('No session bus. Run under dbus-run-session.');
  process.exit(1);
}
const packageDir = resolve(process.argv[2] ?? '');
if (!packageDir || !existsSync(join(packageDir, 'install.sh'))) {
  console.error('Usage: node test/linux/install-test.mjs <unpacked-package-dir>');
  process.exit(1);
}

const base = mkdtempSync(join(tmpdir(), 'lilt-install-test-'));
const home = join(base, 'home');
const dataHome = join(home, '.local', 'share');
const configHome = join(home, '.config');
const cleanEnv = { ...process.env };
for (const key of ['XDG_DATA_HOME', 'XDG_CONFIG_HOME', 'LILT_DATA_DIR', 'LILT_BACKUP_DIR', 'LILT_PORT', 'LILT_MEDIA_HELPER', 'LILT_EXE_PATH', 'LILT_INSTANCE_SUFFIX']) {
  delete cleanEnv[key];
}
const env = {
  ...cleanEnv,
  HOME: home,
  XDG_DATA_HOME: dataHome,
  XDG_CONFIG_HOME: configHome,
};
const installedBin = join(home, '.local', 'bin', 'lilt');
const installedDir = join(dataHome, 'lilt');
const desktopFile = join(dataHome, 'applications', 'lilt.desktop');
const iconFile = join(dataHome, 'icons', 'hicolor', 'scalable', 'apps', 'lilt.svg');
const autostartFile = join(configHome, 'autostart', 'lilt.desktop');
const port = 44072;
const appEnv = {
  ...env,
  LILT_DATA_DIR: join(base, 'data'),
  LILT_BACKUP_DIR: join(base, 'backups'),
  LILT_PORT: String(port),
};
const sleep = (ms) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms));
const run = (command, args, options = {}) => {
  const result = spawnSync(command, args, { encoding: 'utf8', timeout: 20_000, ...options });
  assert.equal(result.status, 0, `${command} ${args.join(' ')} failed:\n${result.stdout}\n${result.stderr}`);
  return result;
};

let host = null;
try {
  run('sh', [join(packageDir, 'install.sh')], { env, cwd: packageDir, stdio: 'pipe' });

  assert.ok(existsSync(join(installedDir, 'lilt-bin')), 'lilt-bin installed');
  assert.ok(existsSync(join(installedDir, 'lilt-media')), 'lilt-media installed');
  assert.ok(existsSync(installedBin), 'launcher symlink installed');
  assert.equal(lstatSync(installedBin).isSymbolicLink(), true, 'lilt is a symlink');
  assert.equal(realpathSync(installedBin), realpathSync(join(installedDir, 'lilt')), 'symlink points at installed launcher');
  assert.ok(existsSync(iconFile), 'icon installed');
  assert.ok(existsSync(desktopFile), 'desktop entry installed');
  const desktop = readFileSync(desktopFile, 'utf8');
  assert.match(desktop, /^Icon=lilt$/m);
  assert.match(desktop, new RegExp(`^Exec="${installedBin.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"$`, 'm'));
  const version = run(installedBin, ['--version'], { env });
  assert.match(version.stdout, /^Lilt \d+\.\d+\.\d+/);

  // Start the installed copy through ~/.local/bin/lilt and check the API.
  host = spawn(installedBin, ['--no-open'], { env: appEnv, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  host.stdout.setEncoding('utf8');
  host.stderr.setEncoding('utf8');
  host.stdout.on('data', (chunk) => { output += chunk; });
  host.stderr.on('data', (chunk) => { output += chunk; });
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
  assert.ok(health, `installed Lilt did not start:\n${output}`);
  assert.equal(health.app, 'lilt');

  // Toggle Start with Linux through the real API and inspect the XDG entry.
  const toggleOn = await fetch(`http://127.0.0.1:${port}/api/startup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ enabled: true }),
  });
  assert.equal(toggleOn.status, 200);
  const stateOn = await toggleOn.json();
  assert.equal(stateOn.startup.available, true);
  assert.equal(stateOn.startup.enabled, true);
  assert.ok(existsSync(autostartFile), 'autostart entry written');
  const autostart = readFileSync(autostartFile, 'utf8');
  assert.match(autostart, /^Name=Lilt$/m);
  assert.match(autostart, /^X-GNOME-Autostart-enabled=true$/m);
  assert.match(autostart, / --no-open$/m);

  const toggleOff = await fetch(`http://127.0.0.1:${port}/api/startup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ enabled: false }),
  });
  assert.equal(toggleOff.status, 200);
  assert.equal(existsSync(autostartFile), false, 'autostart entry removed when disabled');
  const toggleOnAgain = await fetch(`http://127.0.0.1:${port}/api/startup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ enabled: true }),
  });
  assert.equal(toggleOnAgain.status, 200);
  assert.equal(existsSync(autostartFile), true, 'autostart entry re-enabled before uninstall');

  // Put a marker in the normal user data folder to prove uninstall keeps it.
  const userData = join(configHome, 'lilt');
  mkdirSync(userData, { recursive: true });
  writeFileSync(join(userData, 'config.json'), '{"keep":true}\n');

  run(installedBin, ['--stop'], { env: appEnv });
  for (let i = 0; i < 60 && host.exitCode === null; i++) await sleep(100);
  assert.notEqual(host.exitCode, null, 'installed Lilt exited after --stop');

  run('sh', [join(packageDir, 'uninstall.sh')], { env, cwd: packageDir, stdio: 'pipe' });
  assert.equal(existsSync(installedDir), false, 'app folder removed');
  assert.equal(existsSync(installedBin), false, 'launcher symlink removed');
  assert.equal(existsSync(desktopFile), false, 'desktop entry removed');
  assert.equal(existsSync(iconFile), false, 'icon removed');
  assert.equal(existsSync(autostartFile), false, 'autostart entry removed');
  assert.equal(existsSync(join(userData, 'config.json')), true, 'user data kept after uninstall');
  console.log(`Linux install/uninstall test passed (Lilt ${health.version}).`);
} finally {
  if (host && host.exitCode === null) {
    try {
      host.kill('SIGTERM');
    } catch {
      // ignore
    }
  }
  rmSync(base, { recursive: true, force: true });
}
