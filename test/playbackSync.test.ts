import assert from 'node:assert/strict';
import type { ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { LocalPlayer, type PlaybackSource, type PlaybackSourceHandlers } from '../src/local/player.ts';
import { NativeMediaProcess } from '../src/local/media.ts';
import { parseSmtcActionLine, parseSmtcLine, smtcActionScript, updateFromSample, type SmtcSample } from '../src/local/smtc.ts';
import type { PlaybackAction, PlayerUpdate, Track } from '../src/types.ts';
import { waitFor } from './helpers.ts';

const TRACK: Track = {
  id: 'smtc:Test Artist|Test Song',
  kind: 'track',
  title: 'Test Song',
  artist: 'Test Artist',
  album: 'Test Album',
  artworkUrl: '',
  url: 'https://open.spotify.com/search/Test',
  durationMs: 200_000,
  isLocal: false,
};

function nativeSample(overrides: Partial<SmtcSample> = {}): SmtcSample {
  return {
    found: true,
    state: 'playing',
    title: 'Test Song',
    artist: 'Test Artist',
    album: 'Test Album',
    positionMs: 5000,
    durationMs: 200_000,
    sampledAt: 1_700_000_000_000,
    rawPositionMs: 5000,
    timelineUpdatedAt: 1_700_000_000_000,
    controls: { playPause: true, next: true, previous: true, seek: true },
    ...overrides,
  };
}

class SyncFakeSource implements PlaybackSource {
  handlers: PlaybackSourceHandlers | null = null;
  starts = 0;
  stops = 0;
  seekCalls: number[] = [];
  controlCalls: PlaybackAction[] = [];

  start(handlers: PlaybackSourceHandlers): void {
    this.starts++;
    this.handlers = handlers;
  }

  stop(): void {
    this.stops++;
    this.handlers = null;
  }

  async seek(positionMs: number): Promise<void> {
    this.seekCalls.push(positionMs);
  }

  async control(action: PlaybackAction): Promise<void> {
    this.controlCalls.push(action);
  }

  emit(sample: SmtcSample, mono: number): void {
    this.handlers?.onSample(sample, mono);
  }
}

test('parseSmtcLine and updateFromSample carry timeline anchors and transport controls', () => {
  const line = JSON.stringify({
    ok: true,
    found: true,
    title: 'Test Song',
    artist: 'Test Artist',
    album: 'Test Album',
    status: 'playing',
    positionMs: 5000,
    durationMs: 200_000,
    sampledAt: 1_700_000_000_000,
    rawPositionMs: 4800.4,
    timelineUpdatedAt: 1_700_000_000_000,
    controls: { playPause: true, next: false, previous: true, seek: true },
  });
  const event = parseSmtcLine(line);
  assert.equal(event?.kind, 'sample');
  if (event?.kind !== 'sample') return;
  assert.equal(event.sample.rawPositionMs, 4800);
  assert.equal(event.sample.timelineUpdatedAt, 1_700_000_000_000);
  assert.deepEqual(event.sample.controls, { playPause: true, next: false, previous: true, seek: true });

  const update = updateFromSample(event.sample, 1234);
  assert.equal(update.kind, 'track');
  if (update.kind !== 'track') return;
  assert.deepEqual(update.snapshot.controls, { playPause: true, next: false, previous: true, seek: true });

  // Helpers that do not report controls keep the old shape.
  const legacy = parseSmtcLine('{"ok":true,"found":true,"title":"A","artist":"B","status":"playing","positionMs":10,"durationMs":100,"sampledAt":1}');
  assert.equal(legacy?.kind, 'sample');
  if (legacy?.kind === 'sample') {
    assert.equal('controls' in legacy.sample, false);
    assert.equal('rawPositionMs' in legacy.sample, false);
  }
});

test('LocalPlayer ignores stale pre-seek samples and follows the fresh timeline', async () => {
  const source = new SyncFakeSource();
  const updates: PlayerUpdate[] = [];
  let clock = 1_700_000_000_000;
  let mono = 1000;
  const player = new LocalPlayer({
    source,
    onUpdate: (update) => updates.push(update),
    onStatus: () => {},
    nowEpoch: () => clock,
    nowMonotonic: () => mono,
  });
  player.start();
  assert.equal(source.starts, 1);

  source.emit(nativeSample({ positionMs: 5000, rawPositionMs: 5000 }), mono);
  assert.equal(updates.length, 1);
  const first = updates[0];
  assert.equal(first?.kind, 'track');
  if (first?.kind === 'track') {
    assert.equal(first.snapshot.progressMs, 5000);
    assert.deepEqual(first.snapshot.controls, { playPause: true, next: true, previous: true, seek: true });
  }

  // Frame-perfect position while playing: 5.0 s at mono 1000, 5.2 s at mono 1200.
  clock += 200;
  mono = 1200;
  source.emit(nativeSample({ positionMs: 5200, rawPositionMs: 5000, sampledAt: clock }), mono);
  const before = updates.length;

  await player.seek(30_000);
  assert.deepEqual(source.seekCalls, [30_000]);
  const seekUpdate = updates.at(-1);
  assert.equal(seekUpdate?.kind, 'track');
  if (seekUpdate?.kind === 'track') {
    assert.equal(seekUpdate.snapshot.progressMs, 30_000);
    assert.equal(seekUpdate.snapshot.measuredAt, 1200);
  }

  // Spotify's old timeline is still arriving: it must not drag lyrics back.
  clock += 100;
  mono = 1500;
  source.emit(nativeSample({ positionMs: 5500, rawPositionMs: 5000, sampledAt: clock }), mono);
  clock += 100;
  mono = 1600;
  source.emit(nativeSample({ positionMs: 5600, rawPositionMs: 5000, sampledAt: clock }), mono);
  assert.equal(updates.length, before + 1, 'only the immediate seek update was emitted; stale samples were ignored');

  // Spotify has processed the seek and publishes a new timeline anchor.
  clock += 100;
  mono = 1700;
  source.emit(nativeSample({ positionMs: 30_080, rawPositionMs: 30_000, timelineUpdatedAt: clock, sampledAt: clock }), mono);
  const fresh = updates.at(-1);
  assert.equal(fresh?.kind, 'track');
  if (fresh?.kind === 'track') assert.equal(fresh.snapshot.progressMs, 30_080);
  assert.equal(updates.length, before + 2);

  // Normal anchor refreshes keep flowing.
  clock += 100;
  mono = 1800;
  source.emit(nativeSample({ positionMs: 30_180, rawPositionMs: 30_100, timelineUpdatedAt: clock, sampledAt: clock }), mono);
  const next = updates.at(-1);
  if (next?.kind === 'track') assert.equal(next.snapshot.progressMs, 30_180);
  assert.equal(updates.length, before + 3);
  player.stop();
});

test('LocalPlayer waits for two matching samples before accepting an unexplained jump', () => {
  const source = new SyncFakeSource();
  const updates: PlayerUpdate[] = [];
  let clock = 1_700_000_000_000;
  let mono = 1000;
  const player = new LocalPlayer({
    source,
    onUpdate: (update) => updates.push(update),
    onStatus: () => {},
    nowEpoch: () => clock,
    nowMonotonic: () => mono,
  });
  player.start();

  // No timeline anchors (like the PowerShell fallback): positions advance 200 ms per sample.
  const sample = (positionMs: number) => {
    clock += 200;
    mono += 200;
    source.emit(
      {
        found: true,
        state: 'playing',
        title: 'Test Song',
        artist: 'Test Artist',
        album: 'Test Album',
        positionMs,
        durationMs: 200_000,
        sampledAt: clock - 100,
      },
      mono,
    );
  };
  sample(1000);
  sample(1200);
  assert.equal(updates.length, 2);
  sample(60_000); // a single weird sample: ignored for now
  assert.equal(updates.length, 2);
  sample(60_200); // confirms the jump: accepted
  assert.equal(updates.length, 3);
  const jumped = updates.at(-1);
  if (jumped?.kind === 'track') assert.equal(jumped.snapshot.progressMs, 60_200);
  sample(60_400);
  assert.equal(updates.length, 4);
  player.stop();
});

test('LocalPlayer resets its clock on pause/resume and accepts timeline corrections', () => {
  const source = new SyncFakeSource();
  const updates: PlayerUpdate[] = [];
  let clock = 1_700_000_000_000;
  let mono = 1000;
  const player = new LocalPlayer({
    source,
    onUpdate: (update) => updates.push(update),
    onStatus: () => {},
    nowEpoch: () => clock,
    nowMonotonic: () => mono,
  });
  player.start();
  source.emit(nativeSample({ positionMs: 10_000, rawPositionMs: 10_000, sampledAt: clock }), mono);
  clock += 200;
  mono += 200;
  source.emit(nativeSample({ state: 'paused', positionMs: 10_200, rawPositionMs: 10_200, timelineUpdatedAt: clock, sampledAt: clock }), mono);
  const paused = updates.at(-1);
  assert.equal(paused?.kind === 'track' ? paused.snapshot.isPlaying : true, false);

  // While paused, SMTC sometimes revises the frozen position; the new anchor is used.
  clock += 1500;
  mono += 1500;
  source.emit(nativeSample({ state: 'paused', positionMs: 9_500, rawPositionMs: 9_500, timelineUpdatedAt: clock, sampledAt: clock }), mono);
  const revised = updates.at(-1);
  assert.equal(revised?.kind === 'track' ? revised.snapshot.progressMs : -1, 9_500);

  clock += 500;
  mono += 500;
  source.emit(nativeSample({ state: 'playing', positionMs: 10_000, rawPositionMs: 9_500, timelineUpdatedAt: clock, sampledAt: clock }), mono);
  const resumed = updates.at(-1);
  assert.equal(resumed?.kind === 'track' ? resumed.snapshot.isPlaying : false, true);
  assert.equal(resumed?.kind === 'track' ? resumed.snapshot.progressMs : -1, 10_000);
  player.stop();
});

test('LocalPlayer forwards playback controls and restart starts the source again', async () => {
  const source = new SyncFakeSource();
  const player = new LocalPlayer({ source, onUpdate: () => {}, onStatus: () => {} });
  player.start();
  await player.control('playPause');
  await player.control('next');
  await player.control('previous');
  assert.deepEqual(source.controlCalls, ['playPause', 'next', 'previous']);
  player.restart();
  assert.equal(source.stops, 1);
  assert.equal(source.starts, 2);

  const withoutControls: PlaybackSource = {
    start: () => {},
    stop: () => {},
    seek: async () => {},
  };
  const limited = new LocalPlayer({ source: withoutControls, onUpdate: () => {}, onStatus: () => {} });
  await assert.rejects(limited.control('next'), /not available in this build/);
});

class FakeNativeChild extends EventEmitter {
  stdout = new PassThrough();
  stderr = new PassThrough();
  stdin = new PassThrough();
  killed = false;

  kill(): boolean {
    this.killed = true;
    return true;
  }
}

test('NativeMediaProcess sends commands to LiltMedia.exe and matches their replies', async () => {
  const children: FakeNativeChild[] = [];
  const spawnCalls: Array<{ command: string; args: string[] }> = [];
  const inputLines: string[] = [];
  const native = new NativeMediaProcess({
    helperPath: 'C:/Lilt/LiltMedia.exe',
    restartDelayMs: 20,
    spawnImpl: (command, args) => {
      spawnCalls.push({ command, args });
      const child = new FakeNativeChild();
      child.stdin.setEncoding('utf8');
      child.stdin.on('data', (chunk: string) => {
        for (const line of chunk.split('\n').filter(Boolean)) inputLines.push(line);
      });
      children.push(child);
      return child as unknown as ChildProcess;
    },
  });
  const samples: SmtcSample[] = [];
  const errors: Array<string | null> = [];
  native.start({ onSample: (sample) => samples.push(sample), onError: (message) => errors.push(message) });
  assert.equal(spawnCalls[0]?.command, 'C:/Lilt/LiltMedia.exe');
  assert.deepEqual(spawnCalls[0]?.args, ['--poll', '200', '--parent', String(process.pid)]);
  const child = children[0];
  assert.ok(child);

  child.stdout.write('{"ok":true,"ready":true}\n');
  child.stdout.write(
    JSON.stringify({
      ok: true,
      found: true,
      title: 'Test Song',
      artist: 'Test Artist',
      status: 'playing',
      positionMs: 1000,
      durationMs: 200_000,
      sampledAt: 1,
      controls: { playPause: true, next: true, previous: false, seek: true },
    }) + '\n',
  );
  assert.deepEqual(errors, [null]);
  assert.equal(samples.length, 1);
  assert.deepEqual(samples[0]?.controls, { playPause: true, next: true, previous: false, seek: true });

  const next = native.control('next');
  await waitFor(() => inputLines.length === 1, 'next command written');
  assert.equal(JSON.parse(inputLines[0] ?? '{}').action, 'next');
  const nextId = JSON.parse(inputLines[0] ?? '{}').id as number;
  child.stdout.write(JSON.stringify({ ok: true, id: nextId, done: true }) + '\n');
  await next;

  const seek = native.seek(30_000);
  await waitFor(() => inputLines.length === 2, 'seek command written');
  const seekLine = JSON.parse(inputLines[1] ?? '{}');
  assert.equal(seekLine.action, 'seek');
  assert.equal(seekLine.positionMs, 30_000);
  child.stdout.write(JSON.stringify({ ok: false, id: seekLine.id, error: 'Spotify is not open.' }) + '\n');
  await assert.rejects(seek, /Spotify is not open/);

  // Helper crash: pending commands reject and a fresh helper starts.
  const pending = native.control('playPause');
  await waitFor(() => inputLines.length === 3, 'playPause written');
  child.emit('exit', 1, null);
  await assert.rejects(pending, /Windows media lookup stopped/);
  assert.equal(errors.at(-1), 'Windows media lookup stopped. Restarting…');
  await waitFor(() => children.length === 2, 'native helper restart');
  native.stop();
  assert.equal(children[1]?.killed, true);
});

test('the PowerShell fallback can still control Spotify when the native helper is missing', async () => {
  assert.deepEqual(parseSmtcActionLine('{"ok":true,"done":true}'), { ok: true });
  assert.deepEqual(parseSmtcActionLine('{"ok":true,"done":false}'), {
    ok: false,
    error: 'Spotify did not accept that playback command.',
  });
  assert.deepEqual(parseSmtcActionLine('{"ok":false,"error":"Nope"}'), { ok: false, error: 'Nope' });
  assert.equal(parseSmtcActionLine('not json'), null);
  assert.match(smtcActionScript('next'), /TrySkipNextAsync/);
  assert.match(smtcActionScript('previous'), /TrySkipPreviousAsync/);
  assert.match(smtcActionScript('playPause'), /TryTogglePlayPauseAsync/);
  assert.doesNotMatch(smtcActionScript('next'), /__ACTION__/);
  assert.match(smtcActionScript('weird'), /\$action = 'playPause'/);
});
