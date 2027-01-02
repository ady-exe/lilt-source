import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { StartupSetting } from '../src/startup.ts';
import { makeTempDir } from './helpers.ts';

test('Linux autostart writes, reads and removes an XDG desktop entry', (t: TestContext) => {
  const tmp = makeTempDir('linux-autostart');
  t.after(tmp.cleanup);
  const configHome = join(tmp.dir, 'config');
  const setting = new StartupSetting({
    platform: 'linux',
    exePath: '/home/me/My Apps/lilt',
    env: { XDG_CONFIG_HOME: configHome },
    homeDir: tmp.dir,
  });

  assert.deepEqual(setting.getStatus(), { available: true, enabled: false });
  assert.deepEqual(setting.setEnabled(true), { available: true, enabled: true });
  const file = join(configHome, 'autostart', 'lilt.desktop');
  assert.equal(existsSync(file), true);
  const content = readFileSync(file, 'utf8');
  assert.match(content, /^\[Desktop Entry\]$/m);
  assert.match(content, /^Type=Application$/m);
  assert.match(content, /^Name=Lilt$/m);
  assert.match(content, /^Exec="\/home\/me\/My Apps\/lilt" --no-open$/m);
  assert.match(content, /^Terminal=false$/m);
  assert.match(content, /^X-GNOME-Autostart-enabled=true$/m);

  // A fresh instance reads the same state back (so it survives restarts).
  const reader = new StartupSetting({
    platform: 'linux',
    exePath: '/home/me/My Apps/lilt',
    env: { XDG_CONFIG_HOME: configHome },
    homeDir: tmp.dir,
  });
  assert.deepEqual(reader.getStatus(true), { available: true, enabled: true });

  assert.deepEqual(setting.setEnabled(false), { available: true, enabled: false });
  assert.equal(existsSync(file), false);
});

test('Linux autostart respects desktop-entry escaping and disabled flags', (t: TestContext) => {
  const tmp = makeTempDir('linux-autostart-escape');
  t.after(tmp.cleanup);
  const setting = new StartupSetting({
    platform: 'linux',
    exePath: '/opt/My$App 100%/lilt',
    env: { XDG_CONFIG_HOME: join(tmp.dir, 'config') },
    homeDir: tmp.dir,
  });
  setting.setEnabled(true);
  const file = join(tmp.dir, 'config', 'autostart', 'lilt.desktop');
  const content = readFileSync(file, 'utf8');
  assert.match(content, /^Exec="\/opt\/My\\\$App 100%%\/lilt" --no-open$/m);
  assert.deepEqual(setting.getStatus(true), { available: true, enabled: true });
});

test('Linux autostart is unavailable without an installed executable path', () => {
  const setting = new StartupSetting({ platform: 'linux', exePath: '', env: {}, homeDir: '/tmp' });
  assert.deepEqual(setting.getStatus(), { available: false, enabled: false });
  assert.throws(() => setting.setEnabled(true), /installed Linux app/);
});
