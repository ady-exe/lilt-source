import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import test, { type TestContext } from 'node:test';
import {
  DEFAULT_CONFIG,
  DEFAULT_INSTRUMENTAL_TEXT,
  LYRIC_DELAY_MAX,
  LYRIC_DELAY_MIN,
  normalizeConfig,
  validateConfigPatch,
  type AppConfig,
} from '../src/config.ts';
import { defaultDataDir, Store } from '../src/store.ts';
import { makeTempDir } from './helpers.ts';

const DISCORD_ID = '123456789012345678';

test('DEFAULT_CONFIG has sensible defaults', () => {
  assert.deepEqual(DEFAULT_CONFIG, {
    discordClientId: '',
    showWhenPaused: true,
    listenButton: true,
    links: true,
    instrumentalText: '♪ ♪',
    lyricDelayMs: 0,
    statusDisplay: 'lyric',
    cardLayout: 'lyric',
    statistics: true,
    autoUpdateCheck: true,
    openOnPlay: false,
  });
});

test('normalizeConfig falls back to defaults for missing or broken data', () => {
  for (const raw of [null, undefined, 'text', 42, []]) {
    assert.deepEqual(normalizeConfig(raw), DEFAULT_CONFIG);
  }

  const cleaned = normalizeConfig({
    discordClientId: `  ${DISCORD_ID}  `,
    showWhenPaused: 'yes',
    listenButton: false,
    links: 0,
    instrumentalText: '   ',
    lyricDelayMs: Number.NaN,
    statusDisplay: 'banner',
    cardLayout: 'grid',
    statistics: 'yes',
  });
  assert.deepEqual(cleaned, {
    discordClientId: DISCORD_ID,
    showWhenPaused: true,
    listenButton: false,
    links: true,
    instrumentalText: DEFAULT_INSTRUMENTAL_TEXT,
    lyricDelayMs: 0,
    statusDisplay: 'lyric',
    cardLayout: 'lyric',
    statistics: true,
    autoUpdateCheck: true,
    openOnPlay: false,
  });

  // Statistics are on by default for existing configs, and can be turned off.
  assert.equal(normalizeConfig({ discordClientId: DISCORD_ID }).statistics, true);
  assert.equal(normalizeConfig({ statistics: false }).statistics, false);
  assert.equal(normalizeConfig({ statistics: true }).statistics, true);

  // Config files without the preference get the current defaults.
  assert.equal(normalizeConfig({ discordClientId: DISCORD_ID }).statusDisplay, 'lyric');
  assert.equal(normalizeConfig({ discordClientId: DISCORD_ID }).cardLayout, 'lyric');
  // The v1.3 field names carry over to the v1.4 content choices.
  assert.equal(normalizeConfig({ statusDisplay: 'details' }).statusDisplay, 'song');
  assert.equal(normalizeConfig({ statusDisplay: 'state' }).statusDisplay, 'lyric');
  assert.equal(normalizeConfig({ statusDisplay: 'name' }).statusDisplay, 'app');
  assert.equal(normalizeConfig({ statusDisplay: 'song' }).statusDisplay, 'song');
  assert.equal(normalizeConfig({ statusDisplay: 'lyric' }).statusDisplay, 'lyric');
  assert.equal(normalizeConfig({ statusDisplay: 'app' }).statusDisplay, 'app');
  assert.equal(normalizeConfig({ statusDisplay: 1 }).statusDisplay, 'lyric');

  // Before 1.4.4 the status choice also picked the card layout, and upgrades
  // keep the card those users already had.
  assert.equal(normalizeConfig({ statusDisplay: 'details' }).cardLayout, 'song');
  assert.equal(normalizeConfig({ statusDisplay: 'song' }).cardLayout, 'song');
  assert.equal(normalizeConfig({ statusDisplay: 'state' }).cardLayout, 'lyric');
  assert.equal(normalizeConfig({ statusDisplay: 'lyric' }).cardLayout, 'lyric');
  assert.equal(normalizeConfig({ statusDisplay: 'name' }).cardLayout, 'lyric');
  assert.equal(normalizeConfig({ statusDisplay: 'app' }).cardLayout, 'lyric');
  assert.equal(normalizeConfig({ statusDisplay: 1 }).cardLayout, 'lyric');
  // Explicit layouts are independent of the member-list status text.
  assert.equal(normalizeConfig({ statusDisplay: 'song', cardLayout: 'lyric' }).cardLayout, 'lyric');
  assert.equal(normalizeConfig({ statusDisplay: 'lyric', cardLayout: 'song' }).cardLayout, 'song');
  assert.equal(normalizeConfig({ statusDisplay: 'app', cardLayout: 'song' }).cardLayout, 'song');
  assert.equal(normalizeConfig({ cardLayout: 'song' }).statusDisplay, 'lyric');
  assert.equal(normalizeConfig({ cardLayout: 'sideways' }).cardLayout, 'lyric');
});

test('normalizeConfig ignores the old Spotify Client ID from Lilt 1.0 settings', () => {
  const old = normalizeConfig({
    discordClientId: DISCORD_ID,
    spotifyClientId: '0123456789abcdef0123456789abcdef',
    showWhenPaused: false,
  });
  assert.equal('spotifyClientId' in old, false);
  assert.equal(old.discordClientId, DISCORD_ID);
  assert.equal(old.showWhenPaused, false);
});

test('normalizeConfig rejects malformed IDs and clamps the rest', () => {
  assert.equal(normalizeConfig({ discordClientId: 'not-an-id' }).discordClientId, '');
  assert.equal(normalizeConfig({ discordClientId: '123' }).discordClientId, '');

  const clamped = normalizeConfig({
    instrumentalText: `  ${'x'.repeat(200)}  `,
    lyricDelayMs: 99_999,
  });
  assert.equal(Array.from(clamped.instrumentalText).length, 128);
  assert.equal(clamped.lyricDelayMs, LYRIC_DELAY_MAX);

  assert.equal(normalizeConfig({ lyricDelayMs: -99_999 }).lyricDelayMs, LYRIC_DELAY_MIN);
  assert.equal(normalizeConfig({ lyricDelayMs: -42.6 }).lyricDelayMs, -43);
  assert.equal(normalizeConfig({ instrumentalText: '  la la  ' }).instrumentalText, 'la la');
});

test('validateConfigPatch accepts a full, valid update', () => {
  const patch = validateConfigPatch({
    discordClientId: ` ${DISCORD_ID} `,
    showWhenPaused: false,
    listenButton: false,
    links: false,
    instrumentalText: '  ~ ~  ',
    lyricDelayMs: 250,
    statusDisplay: 'app',
    cardLayout: 'song',
    statistics: false,
    autoUpdateCheck: false,
    openOnPlay: true,
  });
  assert.deepEqual(patch, {
    discordClientId: DISCORD_ID,
    showWhenPaused: false,
    listenButton: false,
    links: false,
    instrumentalText: '~ ~',
    lyricDelayMs: 250,
    statusDisplay: 'app',
    cardLayout: 'song',
    statistics: false,
    autoUpdateCheck: false,
    openOnPlay: true,
  });
  assert.equal(patch.autoUpdateCheck, false);
  assert.equal(patch.openOnPlay, true);
});

test('validateConfigPatch allows clearing the ID and resetting the instrumental text', () => {
  assert.deepEqual(validateConfigPatch({ discordClientId: '' }), { discordClientId: '' });
  assert.deepEqual(validateConfigPatch({ instrumentalText: '   ' }), { instrumentalText: DEFAULT_INSTRUMENTAL_TEXT });
  assert.deepEqual(validateConfigPatch({}), {});
});

test('validateConfigPatch produces friendly errors for bad input', () => {
  assert.throws(() => validateConfigPatch(null), /JSON object/);
  assert.throws(() => validateConfigPatch([]), /JSON object/);
  assert.throws(() => validateConfigPatch('x'), /JSON object/);

  assert.throws(() => validateConfigPatch({ discordClientId: 123 }), /Discord Application ID must be text/);
  assert.throws(() => validateConfigPatch({ discordClientId: '12345' }), /17–20 digit number/);
  assert.throws(() => validateConfigPatch({ showWhenPaused: 'yes' }), /must be true or false/);
  assert.throws(() => validateConfigPatch({ listenButton: 1 }), /must be true or false/);
  assert.throws(() => validateConfigPatch({ links: null }), /must be true or false/);
  assert.throws(() => validateConfigPatch({ statistics: 'yes' }), /statistics must be true or false/);
  assert.throws(() => validateConfigPatch({ statistics: 1 }), /statistics must be true or false/);
  assert.deepEqual(validateConfigPatch({ statistics: false }), { statistics: false });
  assert.throws(() => validateConfigPatch({ instrumentalText: 5 }), /must be text/);
  assert.throws(() => validateConfigPatch({ instrumentalText: 'x'.repeat(129) }), /128 characters or fewer/);

  for (const bad of ['0', 1.5, Number.NaN, Number.POSITIVE_INFINITY, null, undefined]) {
    assert.throws(() => validateConfigPatch({ lyricDelayMs: bad }), /whole number of milliseconds/);
  }
  assert.throws(() => validateConfigPatch({ lyricDelayMs: LYRIC_DELAY_MAX + 1 }), /between -5000 and 5000/);
  assert.throws(() => validateConfigPatch({ lyricDelayMs: LYRIC_DELAY_MIN - 1 }), /between -5000 and 5000/);

  assert.deepEqual(validateConfigPatch({ lyricDelayMs: LYRIC_DELAY_MIN }), { lyricDelayMs: LYRIC_DELAY_MIN });
  assert.deepEqual(validateConfigPatch({ lyricDelayMs: LYRIC_DELAY_MAX }), { lyricDelayMs: LYRIC_DELAY_MAX });

  for (const display of ['song', 'lyric', 'app'] as const) {
    assert.deepEqual(validateConfigPatch({ statusDisplay: display }), { statusDisplay: display });
  }
  for (const bad of ['banner', 'Song', 'name', 'state', 'details', '', 0, 2, null, undefined]) {
    assert.throws(() => validateConfigPatch({ statusDisplay: bad }), /song, lyric or app/);
  }

  for (const layout of ['lyric', 'song'] as const) {
    assert.deepEqual(validateConfigPatch({ cardLayout: layout }), { cardLayout: layout });
  }
  for (const bad of ['app', 'Song', 'Lyric', 'grid', '', 0, 1, null, undefined]) {
    assert.throws(() => validateConfigPatch({ cardLayout: bad }), /Card layout must be lyric or song/);
  }
});

test('Store saves and reloads config as JSON and removes old Spotify tokens', (t: TestContext) => {
  const tmp = makeTempDir('store');
  t.after(tmp.cleanup);

  const leftover = join(tmp.dir, 'secrets.json');
  writeFileSync(leftover, '{"refreshToken":"old-token"}\n', 'utf8');

  const store = new Store(tmp.dir);
  assert.equal(existsSync(leftover), false, 'Spotify tokens from Lilt 1.0 are deleted');
  assert.deepEqual(store.loadConfig(), DEFAULT_CONFIG);

  const config: AppConfig = { ...DEFAULT_CONFIG, discordClientId: DISCORD_ID, lyricDelayMs: -120 };
  store.saveConfig(config);
  assert.deepEqual(store.loadConfig(), config);
  assert.deepEqual(JSON.parse(readFileSync(store.configPath, 'utf8')), config);
  assert.ok(readdirSync(tmp.dir).every((name) => !name.endsWith('.tmp')), 'no temporary files are left behind');
});

test('Store tolerates corrupt or partial files', (t: TestContext) => {
  const tmp = makeTempDir('store');
  t.after(tmp.cleanup);
  const store = new Store(join(tmp.dir, 'nested', 'data'));

  store.saveConfig(DEFAULT_CONFIG);
  writeFileSync(store.configPath, '{ not json', 'utf8');
  assert.deepEqual(store.loadConfig(), DEFAULT_CONFIG);

  writeFileSync(store.configPath, JSON.stringify({ discordClientId: 7 }), 'utf8');
  assert.deepEqual(store.loadConfig(), DEFAULT_CONFIG);
});

test('Store keeps data paths together and records the statistics schema marker', (t: TestContext) => {
  const tmp = makeTempDir('store-version');
  t.after(tmp.cleanup);
  const store = new Store(tmp.dir);
  assert.equal(store.statsPath, join(tmp.dir, 'statistics.db'));
  assert.equal(store.logPath, join(tmp.dir, 'lilt.log'));
  assert.equal(store.hostLogPath, join(tmp.dir, 'host.log'));
  assert.equal(store.dataVersionPath, join(tmp.dir, 'data-version.json'));
  assert.equal(existsSync(store.dataVersionPath), false);

  // Clear logs also removes the desktop window's own small log.
  writeFileSync(store.hostLogPath, 'host line\n', 'utf8');
  writeFileSync(join(tmp.dir, 'host.log.old'), 'old host line\n', 'utf8');
  store.clearHostLog();
  assert.equal(existsSync(store.hostLogPath), false);
  assert.equal(existsSync(join(tmp.dir, 'host.log.old')), false);

  store.ensureDataVersion(1);
  assert.deepEqual(JSON.parse(readFileSync(store.dataVersionPath, 'utf8')), { statisticsSchema: 1 });

  // Same schema: the marker is left untouched.
  writeFileSync(store.dataVersionPath, '{"statisticsSchema":1,"note":"kept"}', 'utf8');
  store.ensureDataVersion(1);
  assert.deepEqual(JSON.parse(readFileSync(store.dataVersionPath, 'utf8')), { statisticsSchema: 1, note: 'kept' });

  // A different schema rewrites it; a corrupt marker is replaced.
  store.ensureDataVersion(2);
  assert.deepEqual(JSON.parse(readFileSync(store.dataVersionPath, 'utf8')), { statisticsSchema: 2 });
  writeFileSync(store.dataVersionPath, 'not json', 'utf8');
  store.ensureDataVersion(1);
  assert.deepEqual(JSON.parse(readFileSync(store.dataVersionPath, 'utf8')), { statisticsSchema: 1 });
});

test('defaultDataDir uses LILT_DATA_DIR when set', (t: TestContext) => {
  const previous = process.env.LILT_DATA_DIR;
  t.after(() => {
    if (previous === undefined) delete process.env.LILT_DATA_DIR;
    else process.env.LILT_DATA_DIR = previous;
  });

  process.env.LILT_DATA_DIR = 'relative-test-folder';
  assert.equal(defaultDataDir(), resolve('relative-test-folder'));

  delete process.env.LILT_DATA_DIR;
  const fallback = defaultDataDir();
  assert.ok(fallback.length > 0);
  if (process.platform === 'win32') {
    assert.match(fallback, /Lilt$/);
  } else if (process.platform === 'darwin') {
    assert.match(fallback, /Application Support[\\/]Lilt$/);
  } else {
    assert.match(fallback, /lilt$/);
  }
});
