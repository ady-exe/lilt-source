import assert from 'node:assert/strict';
import type { ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import {
  LocalPlayer,
  SmtcProcess,
  smtcSeekCommand,
  type PlaybackSource,
  type PlaybackSourceHandlers,
} from '../src/local/player.ts';
import {
  parseSmtcLine,
  parseSmtcSeekLine,
  smtcSeekScript,
  updateFromSample,
  type SmtcSample,
} from '../src/local/smtc.ts';
import { positionAt } from '../src/nowPlaying.ts';
import { trackKey } from '../src/track.ts';
import type { PlaybackSnapshot, PlayerUpdate, SpotifyStatus, Track } from '../src/types.ts';
import { sleep, waitFor } from './helpers.ts';

function testTrack(overrides: Partial<Track> = {}): Track {
  return {
    id: 'track-1',
    kind: 'track',
    title: 'Test Song',
    artist: 'Test Artist',
    album: 'Test Album',
    artworkUrl: 'https://img.test/large.jpg',
    url: 'https://open.spotify.com/track/track-1',
    durationMs: 200_000,
    isLocal: false,
    ...overrides,
  };
}

function sample(overrides: Partial<SmtcSample> = {}): SmtcSample {
  return {
    found: true,
    state: 'playing',
    title: 'Test Song',
    artist: 'Test Artist',
    album: 'Test Album',
    positionMs: 5000,
    durationMs: 200_000,
    sampledAt: 1_700_000_000_000,
    ...overrides,
  };
}

function helperLine(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    ok: true,
    found: true,
    title: 'Test Song',
    artist: 'Test Artist',
    album: 'Test Album',
    status: 'playing',
    positionMs: 5000,
    durationMs: 200_000,
    sampledAt: 1_700_000_000_000,
    ...overrides,
  });
}

test('positionAt extrapolates while playing and stays put while paused', () => {
  const snapshot: PlaybackSnapshot = { track: testTrack({ durationMs: 10_000 }), isPlaying: true, progressMs: 5000, measuredAt: 1000 };
  assert.equal(positionAt(snapshot, 2500), 6500);
  assert.equal(positionAt(snapshot, 500), 5000, 'never goes backwards if the clock value is older');
  assert.equal(positionAt(snapshot, 99_000), 10_000, 'never passes the end of the track');
  assert.equal(positionAt({ ...snapshot, isPlaying: false }, 99_000), 5000);
  assert.equal(positionAt({ ...snapshot, progressMs: -10 }, 1000), 0);
});

test('trackKey changes with the song or its length', () => {
  assert.equal(trackKey(testTrack()), trackKey(testTrack()));
  assert.notEqual(trackKey(testTrack()), trackKey(testTrack({ durationMs: 199_999 })));
  assert.notEqual(trackKey(testTrack()), trackKey(testTrack({ kind: 'episode' })));
  assert.notEqual(trackKey(testTrack()), trackKey(testTrack({ id: 'other' })));
});

test('parseSmtcLine reads ready, error and empty events', () => {
  assert.deepEqual(parseSmtcLine('{"ok":true,"ready":true}'), { kind: 'ready' });
  assert.deepEqual(parseSmtcLine('{"ok":false,"error":"Boom"}'), { kind: 'error', message: 'Boom' });
  assert.deepEqual(parseSmtcLine('{"ok":false}'), { kind: 'error', message: 'Windows media lookup failed.' });

  const empty = parseSmtcLine('{"ok":true,"found":false}');
  assert.equal(empty?.kind, 'sample');
  if (empty?.kind === 'sample') {
    assert.equal(empty.sample.found, false);
    assert.equal(empty.sample.state, 'none');
  }

  for (const bad of ['not json', '[]', '"text"', 'null', '42']) {
    assert.equal(parseSmtcLine(bad), null);
  }
});

test('parseSmtcLine reads a playing track and tidies its text', () => {
  const event = parseSmtcLine(
    helperLine({
      title: '  Test   Song ',
      artist: ' Test Artist ',
      album: ' Test Album ',
      positionMs: 5000.4,
      durationMs: 200_000.2,
      sampledAt: 1_700_000_000_000.4,
    }),
  );
  assert.deepEqual(event, {
    kind: 'sample',
    sample: {
      found: true,
      state: 'playing',
      title: 'Test Song',
      artist: 'Test Artist',
      album: 'Test Album',
      positionMs: 5000,
      durationMs: 200_000,
      sampledAt: 1_700_000_000_000,
    },
  });
});

test('parseSmtcLine handles pauses, ads, albums, stops and bad numbers', () => {
  const paused = parseSmtcLine(helperLine({ status: 'paused' }));
  assert.equal(paused?.kind === 'sample' ? paused.sample.state : '', 'paused');

  const opened = parseSmtcLine(helperLine({ status: 'opened' }));
  assert.equal(opened?.kind === 'sample' ? opened.sample.state : '', 'paused');

  const adByTitle = parseSmtcLine(helperLine({ title: 'Advertisement' }));
  assert.equal(adByTitle?.kind === 'sample' ? adByTitle.sample.state : '', 'ad');
  const adByArtist = parseSmtcLine(helperLine({ artist: 'Ad' }));
  assert.equal(adByArtist?.kind === 'sample' ? adByArtist.sample.state : '', 'ad');

  const fallbackArtist = parseSmtcLine(helperLine({ artist: '', albumArtist: 'Album Artist' }));
  assert.equal(fallbackArtist?.kind === 'sample' ? fallbackArtist.sample.artist : '', 'Album Artist');

  const stopped = parseSmtcLine(helperLine({ status: 'stopped' }));
  assert.equal(stopped?.kind === 'sample' ? stopped.sample.found : true, false);
  const closed = parseSmtcLine(helperLine({ status: 'Closed' }));
  assert.equal(closed?.kind === 'sample' ? closed.sample.found : true, false);

  const untitled = parseSmtcLine(helperLine({ title: '  ', artist: '' }));
  assert.equal(untitled?.kind === 'sample' ? untitled.sample.found : true, false);

  const clamped = parseSmtcLine(helperLine({ positionMs: 999_999, durationMs: 200_000, title: 7, album: null }));
  assert.equal(clamped?.kind, 'sample');
  if (clamped?.kind !== 'sample') return;
  assert.equal(clamped.sample.positionMs, 200_000);
  assert.equal(clamped.sample.title, '');
  assert.equal(clamped.sample.album, '');

  const negative = parseSmtcLine(helperLine({ positionMs: -50, durationMs: -10 }));
  assert.equal(negative?.kind === 'sample' ? negative.sample.positionMs : -1, 0);
  assert.equal(negative?.kind === 'sample' ? negative.sample.durationMs : -1, 0);
});

test('updateFromSample builds a track update, ad update or nothing', () => {
  const playing = updateFromSample(sample({ title: 'A & B', artist: 'Artist/One', positionMs: 250_000, durationMs: 200_000 }), 1234);
  assert.equal(playing.kind, 'track');
  if (playing.kind !== 'track') return;
  assert.equal(playing.snapshot.track.id, 'smtc:Artist/One|A & B');
  assert.equal(playing.snapshot.track.title, 'A & B');
  assert.equal(playing.snapshot.track.artist, 'Artist/One');
  assert.equal(playing.snapshot.track.album, 'Test Album');
  assert.equal(playing.snapshot.track.artworkUrl, '');
  assert.equal(playing.snapshot.track.url, `https://open.spotify.com/search/${encodeURIComponent('Artist/One A & B')}`);
  assert.equal(playing.snapshot.isPlaying, true);
  assert.equal(playing.snapshot.progressMs, 200_000, 'position is clamped to the length');
  assert.equal(playing.snapshot.measuredAt, 1234);

  const paused = updateFromSample(sample({ state: 'paused' }), 99);
  assert.equal(paused.kind === 'track' ? paused.snapshot.isPlaying : true, false);

  const missing = updateFromSample(sample({ title: '', artist: '' }), 1);
  assert.equal(missing.kind, 'track');
  if (missing.kind !== 'track') return;
  assert.equal(missing.snapshot.track.title, 'Unknown track');
  assert.equal(missing.snapshot.track.artist, 'Unknown artist');

  assert.deepEqual(updateFromSample(sample({ found: false, state: 'none' }), 1), { kind: 'nothing' });
  assert.deepEqual(updateFromSample(sample({ state: 'ad' }), 1), { kind: 'ad' });
});

class FakeSource implements PlaybackSource {
  handlers: PlaybackSourceHandlers | null = null;
  starts = 0;
  stops = 0;
  seekCalls: number[] = [];
  seekError: Error | null = null;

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
    if (this.seekError) throw this.seekError;
  }

  emitSample(value: SmtcSample, receivedAtMono = 1000): void {
    this.handlers?.onSample(value, receivedAtMono);
  }

  emitError(message: string | null): void {
    this.handlers?.onError(message);
  }
}

test('LocalPlayer stamps samples, tracks detection and clears on errors', async () => {
  const source = new FakeSource();
  const updates: PlayerUpdate[] = [];
  const statuses: SpotifyStatus[] = [];
  const player = new LocalPlayer({
    source,
    onUpdate: (update) => updates.push(update),
    onStatus: (status) => statuses.push(status),
    nowEpoch: () => 10_000,
  });

  player.start();
  player.start();
  assert.equal(source.starts, 1, 'starting twice is harmless');

  // The helper sampled 100 ms before the line reached us at mono time 1000.
  source.emitSample(sample({ sampledAt: 9_900, positionMs: 5000 }), 1000);
  assert.equal(updates.length, 1);
  const first = updates[0];
  assert.equal(first?.kind, 'track');
  if (first?.kind === 'track') {
    assert.equal(first.snapshot.measuredAt, 900, 'transport delay is subtracted from measuredAt');
    assert.equal(first.snapshot.progressMs, 5000);
  }
  assert.deepEqual(statuses.at(-1), { detected: true, error: null });
  assert.deepEqual(player.getStatus(), { detected: true, error: null });

  // Repeated samples with the same state do not repeat the status callback.
  const statusCount = statuses.length;
  source.emitSample(sample({ sampledAt: 9_950 }), 1050);
  assert.equal(statuses.length, statusCount);
  assert.equal(updates.length, 2);

  // Nothing playing: status changes, update says nothing.
  source.emitSample(sample({ found: false, state: 'none', sampledAt: 0 }), 1100);
  assert.deepEqual(statuses.at(-1), { detected: false, error: null });
  assert.deepEqual(updates.at(-1), { kind: 'nothing' });

  // A helper error clears playback and is reported; becoming healthy clears only the error.
  source.emitSample(sample({ sampledAt: 9_950 }), 1200);
  source.emitError('Boom');
  assert.deepEqual(statuses.at(-1), { detected: false, error: 'Boom' });
  assert.deepEqual(updates.at(-1), { kind: 'nothing' });
  const updatesBeforeHealthy = updates.length;
  source.emitError(null);
  assert.deepEqual(statuses.at(-1), { detected: false, error: null });
  assert.equal(updates.length, updatesBeforeHealthy, 'a healthy source alone does not fake a sample');

  await player.seek(12_500);
  assert.deepEqual(source.seekCalls, [12_500]);
  source.seekError = new Error('Spotify could not move to that point in the song.');
  await assert.rejects(player.seek(20_000), /could not move to that point/);
  assert.deepEqual(source.seekCalls, [12_500, 20_000]);
  source.seekError = null;

  player.stop();
  player.stop();
  assert.equal(source.stops, 1);
});

class FakeChild extends EventEmitter {
  stdout = new PassThrough();
  stderr = new PassThrough();
  killed = false;

  kill(): boolean {
    this.killed = true;
    return true;
  }
}

test('SmtcProcess reads helper lines and restarts the helper after it exits', async () => {
  const children: FakeChild[] = [];
  const calls: Array<{ command: string; args: string[] }> = [];
  const samples: SmtcSample[] = [];
  const errors: Array<string | null> = [];

  const smtcProcess = new SmtcProcess({
    restartDelayMs: 20,
    spawnImpl: (command, args) => {
      calls.push({ command, args });
      const child = new FakeChild();
      children.push(child);
      return child as unknown as ChildProcess;
    },
  });

  smtcProcess.start({
    onSample: (value) => samples.push(value),
    onError: (message) => errors.push(message),
  });

  assert.equal(children.length, 1);
  assert.equal(calls[0]?.command, 'powershell.exe');
  assert.ok(calls[0]?.args.includes('-NoProfile'));
  assert.ok(calls[0]?.args.includes('-NonInteractive'));
  assert.ok(calls[0]?.args.includes('-EncodedCommand'));
  const encoded = calls[0]?.args.at(-1) ?? '';
  const decoded = Buffer.from(encoded, 'base64').toString('utf16le');
  assert.match(decoded, /GlobalSystemMediaTransportControlsSessionManager/);
  assert.match(decoded, /Contains\('spotify'\)/);
  assert.match(decoded, /LastUpdatedTime/);
  assert.match(decoded, new RegExp(`\\$parentPid = ${process.pid}\\b`), 'the helper watches its parent process');
  assert.doesNotMatch(decoded, /__POLL_MS__|__PARENT_PID__/);
  assert.match(decoded, /\$parent\.HasExited/);
  assert.match(decoded, /\$pollMs = 250\b/);
  assert.match(decoded, /Start-Sleep -Milliseconds \$pollMs/);

  const first = children[0];
  assert.ok(first);
  const line = helperLine({ title: 'Song A' });
  first.stdout.write('{"ok":true,"rea');
  first.stdout.write(`dy":true}\nnot json\n${line.slice(0, 20)}`);
  first.stdout.write(`${line.slice(20)}\r\n${JSON.stringify({ ok: false, error: 'Boom' })}\n`);

  assert.deepEqual(errors, [null, 'Boom']);
  assert.equal(samples.length, 1);
  assert.equal(samples[0]?.title, 'Song A');
  assert.equal(samples[0]?.state, 'playing');

  // The helper dies: report it, then start a fresh one.
  first.emit('exit', 1, null);
  assert.equal(errors.at(-1), 'Windows media lookup stopped. Restarting…');
  await waitFor(() => children.length === 2, 'helper restart');
  first.stdout.write(`${helperLine({ title: 'Old helper' })}\n`);
  assert.equal(samples.length, 1, 'lines from the old helper are ignored');

  const second = children[1];
  assert.ok(second);
  second.stdout.write(`${helperLine({ title: 'Song B', status: 'paused' })}\n`);
  assert.equal(samples.length, 2);
  assert.equal(samples[1]?.title, 'Song B');
  assert.equal(samples[1]?.state, 'paused');

  smtcProcess.stop();
  assert.equal(second.killed, true);
  second.emit('exit', null, null);
  await sleep(40);
  assert.equal(children.length, 2, 'no restart after stop');
});

test('SmtcProcess reports a helper that cannot start and tries again', async () => {
  const children: FakeChild[] = [];
  const errors: Array<string | null> = [];
  let attempts = 0;

  const smtcProcess = new SmtcProcess({
    restartDelayMs: 10,
    spawnImpl: () => {
      attempts++;
      if (attempts === 1) throw new Error('nope');
      const child = new FakeChild();
      children.push(child);
      return child as unknown as ChildProcess;
    },
  });

  smtcProcess.start({ onSample: () => {}, onError: (message) => errors.push(message) });
  assert.equal(errors.length, 1);
  assert.match(errors[0] ?? '', /Could not start Windows media lookup: nope/);

  await waitFor(() => children.length === 1, 'second helper attempt');
  const child = children[0];
  assert.ok(child);
  child.emit('error', new Error('cannot spawn'));
  assert.match(errors.at(-1) ?? '', /Could not start Windows media lookup: cannot spawn/);
  smtcProcess.stop();
  await sleep(30);
  assert.equal(children.length, 1, 'no further attempt after stop');
});

test('parseSmtcSeekLine and the one-shot seek script handle results and errors', () => {
  assert.deepEqual(parseSmtcSeekLine('{"ok":true,"sought":true}'), { ok: true });
  assert.deepEqual(parseSmtcSeekLine('{"ok":true,"sought":false}'), {
    ok: false,
    error: 'Spotify could not move to that point in the song.',
  });
  assert.deepEqual(parseSmtcSeekLine('{"ok":false,"error":"Spotify is not open."}'), {
    ok: false,
    error: 'Spotify is not open.',
  });
  assert.deepEqual(parseSmtcSeekLine('{"ok":false,"error":"  "}'), {
    ok: false,
    error: 'Could not seek in Spotify.',
  });
  for (const bad of ['not json', '[]', 'null', '42', '{"ok":true}', '{"sought":true}']) {
    assert.equal(parseSmtcSeekLine(bad), null);
  }

  const script = smtcSeekScript(45_600.4);
  assert.match(script, /\$requestMs = 45600\b/);
  assert.doesNotMatch(script, /__SEEK_MS__/);
  assert.match(script, /IsPlaybackPositionEnabled/);
  assert.match(script, /TryChangePlaybackPositionAsync/);
  assert.match(script, /\$timeline\.StartTime\.Ticks/);
  assert.match(script, /10000/);
  assert.match(smtcSeekScript(-50), /\$requestMs = 0\b/);
  assert.match(smtcSeekScript(Number.NaN), /\$requestMs = 0\b/);

  const { command, args } = smtcSeekCommand(45_000);
  assert.equal(command, 'powershell.exe');
  assert.ok(args.includes('-EncodedCommand'));
  assert.equal(Buffer.from(args.at(-1) ?? '', 'base64').toString('utf16le'), smtcSeekScript(45_000));
});

test('SmtcProcess.seek runs a one-shot helper and understands its result', async () => {
  const children: FakeChild[] = [];
  const calls: Array<{ command: string; args: string[] }> = [];
  const smtcProcess = new SmtcProcess({
    spawnImpl: (command, args) => {
      calls.push({ command, args });
      const child = new FakeChild();
      children.push(child);
      return child as unknown as ChildProcess;
    },
  });

  const success = smtcProcess.seek(45_000);
  const first = children[0];
  assert.ok(first);
  assert.equal(calls[0]?.command, 'powershell.exe');
  const decoded = Buffer.from(calls[0]?.args.at(-1) ?? '', 'base64').toString('utf16le');
  assert.match(decoded, /\$requestMs = 45000\b/);
  first.stdout.write('noise\n{"ok":true,"sought":true}\n');
  first.emit('close', 0, null);
  await success;

  const refused = smtcProcess.seek(1000);
  const second = children[1];
  assert.ok(second);
  second.stdout.write('{"ok":true,"sought":false}\n');
  second.emit('close', 0, null);
  await assert.rejects(refused, /could not move to that point/);

  const missing = smtcProcess.seek(1000);
  const third = children[2];
  assert.ok(third);
  third.stdout.write('{"ok":false,"error":"Spotify is not open in the desktop app."}\n');
  third.emit('close', 0, null);
  await assert.rejects(missing, /Spotify is not open in the desktop app/);

  const crashed = smtcProcess.seek(1000);
  const fourth = children[3];
  assert.ok(fourth);
  fourth.stdout.write('not json\n');
  fourth.emit('close', 1, null);
  await assert.rejects(crashed, /could not change the song position/);

  const spawnFailure = new SmtcProcess({
    spawnImpl: () => {
      throw new Error('powershell missing');
    },
  });
  await assert.rejects(spawnFailure.seek(1000), /Could not reach Spotify/);
});

test('SmtcProcess.seek times out and stop cancels an in-flight seek', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.after(() => t.mock.timers.reset());
  const children: FakeChild[] = [];
  const smtcProcess = new SmtcProcess({
    seekTimeoutMs: 1000,
    spawnImpl: () => {
      const child = new FakeChild();
      children.push(child);
      return child as unknown as ChildProcess;
    },
  });

  const timedOutSeek = smtcProcess.seek(1000);
  const timedOut = children[0];
  assert.ok(timedOut);
  t.mock.timers.tick(999);
  assert.equal(timedOut.killed, false);
  t.mock.timers.tick(1);
  await assert.rejects(timedOutSeek, /took too long/);
  assert.equal(timedOut.killed, true);
  timedOut.emit('close', null, null);

  const pending = smtcProcess.seek(2000);
  const inFlight = children[1];
  assert.ok(inFlight);
  smtcProcess.stop();
  await assert.rejects(pending, /Lilt stopped/);
  assert.equal(inFlight.killed, true);
});
