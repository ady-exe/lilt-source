import assert from 'node:assert/strict';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { DEFAULT_CONFIG, type AppConfig } from '../src/config.ts';
import { StatisticsService } from '../src/stats.ts';
import { Store } from '../src/store.ts';
import { makeTempDir } from './helpers.ts';

const TRACK = {
  id: 'smtc:Test Artist|Test Song',
  kind: 'track' as const,
  title: 'Test Song',
  artist: 'Test Artist',
  album: 'Test Album',
  artworkUrl: '',
  url: 'https://open.spotify.com/search/Test',
  durationMs: 200_000,
  isLocal: false,
};

function trackUpdate(positionMs: number) {
  return {
    kind: 'track' as const,
    snapshot: { track: TRACK, isPlaying: true, progressMs: positionMs, measuredAt: 0 },
  };
}

test('Store mirrors settings and restores the newest copy if the main config is lost or damaged', (t: TestContext) => {
  const tmp = makeTempDir('store-backup');
  const mirror = makeTempDir('store-mirror');
  t.after(tmp.cleanup);
  t.after(mirror.cleanup);
  const store = new Store(tmp.dir, mirror.dir);
  assert.equal(store.backupDir, mirror.dir);
  assert.equal(new Store(tmp.dir).backupDir, join(tmp.dir, 'backups'), 'an explicit data folder keeps safety copies beside it');

  const first: AppConfig = { ...DEFAULT_CONFIG, discordClientId: '123456789012345678', listenButton: false };
  const second: AppConfig = { ...first, cardLayout: 'song', links: false, openOnPlay: true };
  store.saveConfig(first);
  store.saveConfig(second);
  assert.equal(existsSync(store.configMirrorPath), true);
  assert.equal(existsSync(store.configBackupPath), true);

  // Deleting the main config (for example an uninstall that clears %APPDATA%)
  // restores the newest settings, not the previous generation.
  rmSync(store.configPath);
  assert.deepEqual(store.loadConfig(), second);
  assert.equal(existsSync(store.configPath), true, 'the restored config is written back');
  assert.deepEqual(JSON.parse(readFileSync(store.configPath, 'utf8')), second);

  // A damaged main file is healed from the same newest mirror.
  writeFileSync(store.configPath, '{ definitely not json', 'utf8');
  assert.deepEqual(store.loadConfig(), second);
  assert.deepEqual(JSON.parse(readFileSync(store.configPath, 'utf8')), second);

  // Even if the whole data folder is gone, the separate mirror still restores it.
  rmSync(tmp.dir, { recursive: true, force: true });
  assert.deepEqual(store.loadConfig(), second);
  assert.equal(existsSync(store.configMirrorPath), true);
});

test('Store keeps one previous config generation and a previous mirror', (t: TestContext) => {
  const tmp = makeTempDir('store-backup-rotation');
  t.after(tmp.cleanup);
  const store = new Store(tmp.dir);
  const first: AppConfig = { ...DEFAULT_CONFIG, discordClientId: '123456789012345678', lyricDelayMs: 100 };
  const second: AppConfig = { ...first, lyricDelayMs: 200 };
  const third: AppConfig = { ...first, lyricDelayMs: 300 };
  store.saveConfig(first);
  store.saveConfig(second);
  store.saveConfig(third);
  assert.deepEqual(JSON.parse(readFileSync(store.configMirrorPath, 'utf8')), third);
  assert.deepEqual(JSON.parse(readFileSync(store.configPreviousMirrorPath, 'utf8')), second);

  // Without any mirror, the local backup copy still brings settings back.
  rmSync(store.configMirrorPath);
  rmSync(store.configPreviousMirrorPath);
  rmSync(store.configPath);
  assert.deepEqual(store.loadConfig(), second);
});

test('statistics safety copies restore missing or damaged databases and respect Clear statistics', (t: TestContext) => {
  const tmp = makeTempDir('stats-backup');
  t.after(tmp.cleanup);
  const dbPath = join(tmp.dir, 'statistics.db');
  const backupDir = join(tmp.dir, 'backups');
  let now = 1_000_000;

  const first = new StatisticsService({ dbPath, backupDir, now: () => now });
  first.setEnabled(true, now);
  first.observe(trackUpdate(1000), now);
  for (let i = 0; i < 6; i++) {
    now += 1000;
    first.observe(trackUpdate(1000 + (i + 1) * 1000), now);
  }
  assert.equal(first.snapshot().totalPlays, 1);
  first.observe({ kind: 'nothing' }, now + 500);
  assert.equal(first.snapshot().totalPlays, 1);
  first.stop(now + 500);
  const backupPath = join(backupDir, 'statistics.db');
  assert.equal(existsSync(backupPath), true, 'finishing a play refreshes the safety copy');

  // Missing database after an uninstall-like wipe: restore from the backup.
  rmSync(dbPath);
  const restored = new StatisticsService({ dbPath, backupDir, now: () => now });
  restored.setEnabled(true, now);
  assert.equal(restored.available, true);
  assert.equal(restored.snapshot().totalPlays, 1);
  assert.equal(existsSync(dbPath), true);
  restored.stop(now);

  // Corrupt database: move the damaged file aside and use the safety copy.
  writeFileSync(dbPath, 'this is not a sqlite database', 'utf8');
  const repaired = new StatisticsService({ dbPath, backupDir, now: () => now });
  repaired.setEnabled(true, now);
  assert.equal(repaired.available, true);
  assert.equal(repaired.snapshot().totalPlays, 1);
  repaired.stop(now);

  // Clear statistics also clears the safety copy, so an intentional reset is
  // never undone by restoring the old plays.
  const cleared = new StatisticsService({ dbPath, backupDir, now: () => now });
  cleared.setEnabled(true, now);
  cleared.clear();
  assert.equal(cleared.snapshot().totalPlays, 0);
  cleared.stop(now);
  rmSync(dbPath);
  const afterClear = new StatisticsService({ dbPath, backupDir, now: () => now });
  afterClear.setEnabled(true, now);
  assert.equal(afterClear.available, true);
  assert.equal(afterClear.snapshot().totalPlays, 0, 'cleared statistics stay cleared');
  afterClear.stop(now);
});

test('an active play is snapshotted while it is still playing', (t: TestContext) => {
  const tmp = makeTempDir('stats-live-backup');
  t.after(tmp.cleanup);
  const dbPath = join(tmp.dir, 'statistics.db');
  const backupDir = join(tmp.dir, 'backups');
  let now = 2_000_000;
  const service = new StatisticsService({ dbPath, backupDir, now: () => now, backupIntervalMs: 10_000 });
  service.setEnabled(true, now);
  service.observe(trackUpdate(0), now);
  for (let i = 0; i < 11; i++) {
    now += 1000;
    service.observe(trackUpdate((i + 1) * 1000), now);
  }
  // Do not close the service: the backup on disk already has the in-progress play.
  const backupPath = join(backupDir, 'statistics.db');
  assert.equal(existsSync(backupPath), true);
  const snapshot = new StatisticsService({ dbPath: backupPath, now: () => now });
  assert.equal(snapshot.available, true);
  assert.ok(snapshot.snapshot().totalPlays >= 1, 'the safety copy includes the song that is still playing');
  snapshot.stop(now);
  service.stop(now);
});
