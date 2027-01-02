// Linux-only integration test for build/lilt-media against a mock MPRIS service.
// Run inside a session bus, e.g.:
//   dbus-run-session -- node test/linux/mpris-helper-test.mjs
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

if (process.platform !== 'linux') {
  console.log('Linux MPRIS helper test skipped: not Linux.');
  process.exit(0);
}
if (!process.env.DBUS_SESSION_BUS_ADDRESS) {
  console.error('No session bus. Run under: dbus-run-session -- node test/linux/mpris-helper-test.mjs');
  process.exit(1);
}
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const helper = join(root, 'build', 'lilt-media');
if (!existsSync(helper)) {
  console.error('build/lilt-media is missing. Run npm run build:linux-media first.');
  process.exit(1);
}

const base = mkdtempSync(join(tmpdir(), 'lilt-mpris-test-'));
const statePath = join(base, 'state.json');
const eventsPath = join(base, 'events.jsonl');
const mockPath = join(root, 'test', 'linux', 'mock-mpris.py');
const defaultState = {
  status: 'Playing',
  title: 'Test Song',
  artist: ['Test Artist', 'Featured'],
  album: 'Test Album',
  length_us: 200_000_000,
  position_us: 42_000_000,
  track_id: '/org/mpris/MediaPlayer2/Track/1',
  can_control: true,
  can_play: true,
  can_pause: true,
  can_next: true,
  can_previous: true,
  can_seek: true,
};
const writeState = (patch) => writeFileSync(statePath, JSON.stringify({ ...defaultState, ...patch }), 'utf8');
writeState({});

const sleep = (ms) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms));
const children = [];
const cleanup = async () => {
  for (const child of children) {
    try {
      child.kill('SIGTERM');
    } catch {
      // already gone
    }
  }
  await sleep(200);
  rmSync(base, { recursive: true, force: true });
};
process.on('exit', () => {
  for (const child of children) {
    try {
      child.kill('SIGTERM');
    } catch {
      // ignore
    }
  }
});

try {
  const mock = spawn('python3', [mockPath, 'org.mpris.MediaPlayer2.spotify', statePath, eventsPath], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  children.push(mock);
  let mockOut = '';
  let mockErr = '';
  mock.stdout.setEncoding('utf8');
  mock.stderr.setEncoding('utf8');
  mock.stdout.on('data', (chunk) => { mockOut += chunk; });
  mock.stderr.on('data', (chunk) => { mockErr += chunk; });
  for (let i = 0; i < 80 && !mockOut.includes('READY'); i++) await sleep(100);
  assert.ok(mockOut.includes('READY'), `mock MPRIS service did not start: ${mockOut}\n${mockErr}`);

  const media = spawn(helper, ['--poll', '100', '--parent', String(process.pid)], {
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  children.push(media);
  let buffer = '';
  let mediaErr = '';
  const lines = [];
  media.stdout.setEncoding('utf8');
  media.stderr.setEncoding('utf8');
  media.stdout.on('data', (chunk) => {
    buffer += chunk;
    const parts = buffer.split(/\r?\n/);
    buffer = parts.pop() ?? '';
    for (const line of parts) if (line.trim()) lines.push(JSON.parse(line));
  });
  media.stderr.on('data', (chunk) => { mediaErr += chunk; });

  const waitFor = async (predicate, label, timeoutMs = 8000) => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const found = lines.find(predicate) ?? lines.findLast(predicate);
      if (found) return found;
      await sleep(100);
    }
    throw new Error(`Timed out waiting for ${label}. Lines: ${JSON.stringify(lines)}\nstderr: ${mediaErr}`);
  };

  await waitFor((line) => line.ready === true, 'helper ready');
  const first = await waitFor((line) => line.found === true && line.title === 'Test Song', 'first sample');
  assert.equal(first.status, 'playing');
  assert.equal(first.artist, 'Test Artist, Featured');
  assert.equal(first.album, 'Test Album');
  assert.equal(first.positionMs, 42_000);
  assert.equal(first.durationMs, 200_000);
  assert.deepEqual(first.controls, { playPause: true, next: true, previous: true, seek: true });
  assert.ok(first.sampledAt > 1_600_000_000_000, 'sampledAt is a Unix epoch millisecond value');

  const send = (command) => media.stdin.write(`${JSON.stringify(command)}\n`);
  send({ id: 1, action: 'playPause' });
  send({ id: 2, action: 'next' });
  send({ id: 3, action: 'previous' });
  send({ id: 4, action: 'seek', positionMs: 61_000 });
  await waitFor((line) => line.id === 4, 'command replies');
  for (const id of [1, 2, 3, 4]) {
    const reply = await waitFor((line) => line.id === id, `reply ${id}`);
    assert.equal(reply.ok, true, `command ${id} accepted`);
  }

  const events = () =>
    existsSync(eventsPath)
      ? readFileSync(eventsPath, 'utf8').trim().split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line))
      : [];
  for (let i = 0; i < 40 && events().length < 4; i++) await sleep(100);
  const mockEvents = events();
  assert.deepEqual(mockEvents.map((event) => event.method), ['PlayPause', 'Next', 'Previous', 'SetPosition']);
  assert.equal(mockEvents[3].trackId, '/org/mpris/MediaPlayer2/Track/1');
  assert.equal(mockEvents[3].position, 61_000_000);

  // Track change, pause, seek capability change, and stopping the service.
  writeState({ title: 'Second Song', artist: ['Another Artist'], position_us: 12_000_000, status: 'Paused', can_seek: false });
  const second = await waitFor((line) => line.found === true && line.title === 'Second Song', 'second sample');
  assert.equal(second.status, 'paused');
  assert.equal(second.artist, 'Another Artist');
  assert.equal(second.positionMs, 12_000);
  assert.deepEqual(second.controls, { playPause: true, next: true, previous: true, seek: false });

  send({ id: 5, action: 'seek', positionMs: 50_000 });
  const refused = await waitFor((line) => line.id === 5, 'seek refusal');
  assert.equal(refused.ok, false);
  assert.match(refused.error, /cannot change the position/);

  mock.kill('SIGTERM');
  await waitFor((line) => line.found === false, 'empty sample after mock exits');

  send({ id: 6, action: 'quit' });
  const quit = await waitFor((line) => line.id === 6, 'quit reply');
  assert.equal(quit.ok, true);
  await new Promise((resolveExit) => {
    if (media.exitCode !== null) resolveExit();
    else media.once('exit', resolveExit);
    setTimeout(resolveExit, 3000);
  });
  console.log('Linux MPRIS helper integration test passed.');
} finally {
  await cleanup();
}
