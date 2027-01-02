import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { silentLog } from '../src/log.ts';
import {
  defaultPipePrefixes,
  DiscordIpc,
  decodeFrames,
  encodeFrame,
  type DecodedFrame,
} from '../src/presence/discord.ts';
import type { DiscordStatus } from '../src/types.ts';
import { makeTestPipePrefix, sleep, waitFor } from './helpers.ts';

const CLIENT_ID = '123456789012345678';
const OP_HANDSHAKE = 0;
const OP_FRAME = 1;
const OP_PING = 3;
const OP_PONG = 4;

interface TestPipe {
  path: string;
  frames: DecodedFrame[];
  sockets: net.Socket[];
  close(): Promise<void>;
}

/** A tiny stand-in for Discord's IPC pipe. */
async function listenPipe(path: string, onFrame: (frame: DecodedFrame, socket: net.Socket) => void): Promise<TestPipe> {
  const frames: DecodedFrame[] = [];
  const sockets: net.Socket[] = [];

  const server = net.createServer((socket) => {
    sockets.push(socket);
    socket.on('error', () => {});
    let buffer: Buffer = Buffer.alloc(0);
    socket.on('data', (chunk: Buffer) => {
      const decoded = decodeFrames(Buffer.concat([buffer, chunk]));
      buffer = decoded.rest;
      for (const frame of decoded.frames) {
        frames.push(frame);
        onFrame(frame, socket);
      }
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(path, () => {
      server.removeListener('error', reject);
      resolve();
    });
  });
  server.on('error', () => {});

  return {
    path,
    frames,
    sockets,
    close: () =>
      new Promise<void>((resolve) => {
        for (const socket of sockets) socket.destroy();
        server.close(() => resolve());
      }),
  };
}

function sendReady(socket: net.Socket): void {
  socket.write(
    encodeFrame(OP_FRAME, {
      cmd: 'DISPATCH',
      evt: 'READY',
      data: { v: 1, user: { id: '1', username: 'tester', global_name: 'Tester' } },
    }),
  );
}

function makeIpc(t: TestContext, pipePrefix: string, options: { pipeCount?: number; retryDelayMs?: number } = {}) {
  const ipc = new DiscordIpc(CLIENT_ID, {
    log: silentLog,
    pipePrefix,
    pipeCount: options.pipeCount ?? 5,
    retryDelayMs: options.retryDelayMs ?? 25,
    handshakeTimeoutMs: 800,
    pipeOpenTimeoutMs: 150,
  });
  const statuses: DiscordStatus[] = [];
  const rpcErrors: string[] = [];
  ipc.on('status', (status: DiscordStatus) => statuses.push(status));
  ipc.on('rpcError', (message: string) => rpcErrors.push(message));
  t.after(() => {
    ipc.removeAllListeners();
    ipc.stop();
  });
  return { ipc, statuses, rpcErrors };
}

test('encodeFrame and decodeFrames handle partial streams, bad JSON and oversized frames', () => {
  const first = encodeFrame(OP_FRAME, { hello: 'world' });
  const second = encodeFrame(OP_PING, { challenge: 7 });
  const stream = Buffer.concat([first, second]);

  const whole = decodeFrames(stream);
  assert.equal(whole.frames.length, 2);
  assert.equal(whole.frames[0]?.op, OP_FRAME);
  assert.deepEqual(whole.frames[0]?.payload, { hello: 'world' });
  assert.equal(whole.frames[1]?.op, OP_PING);
  assert.deepEqual(whole.frames[1]?.payload, { challenge: 7 });
  assert.equal(whole.rest.length, 0);

  const partial = decodeFrames(stream.subarray(0, first.length + 5));
  assert.equal(partial.frames.length, 1);
  const completed = decodeFrames(Buffer.concat([partial.rest, stream.subarray(first.length + 5)]));
  assert.equal(completed.frames.length, 1);
  assert.deepEqual(completed.frames[0]?.payload, { challenge: 7 });

  const headerOnly = decodeFrames(Buffer.from([1, 0, 0, 0]));
  assert.equal(headerOnly.frames.length, 0);
  assert.equal(headerOnly.rest.length, 4);

  const badJson = Buffer.from([1, 0, 0, 0, 3, 0, 0, 0, 0x7b, 0x7b, 0x7b]);
  const decodedBad = decodeFrames(badJson);
  assert.equal(decodedBad.frames.length, 1);
  assert.equal(decodedBad.frames[0]?.json, '{{{');
  assert.equal(decodedBad.frames[0]?.payload, null);

  const oversized = Buffer.alloc(8);
  oversized.writeUInt32LE(1, 0);
  oversized.writeUInt32LE(16 * 1024 * 1024 + 1, 4);
  assert.throws(() => decodeFrames(oversized), /oversized frame/);
});

test('defaultPipePrefixes covers native, Flatpak and Snap Discord sockets', () => {
  const linux = defaultPipePrefixes({
    platform: 'linux',
    env: { XDG_RUNTIME_DIR: '/run/user/1000', TMPDIR: '/var/tmp' },
  });
  assert.deepEqual(linux, [
    '/run/user/1000/discord-ipc-',
    '/var/tmp/discord-ipc-',
    '/run/user/1000/app/com.discordapp.Discord/discord-ipc-',
    '/run/user/1000/app/com.discordapp.DiscordCanary/discord-ipc-',
    '/run/user/1000/app/com.discordapp.DiscordPTB/discord-ipc-',
    '/run/user/1000/snap.discord/discord-ipc-',
    '/run/user/1000/snap.discord-canary/discord-ipc-',
    '/tmp/discord-ipc-',
  ]);
  assert.deepEqual(defaultPipePrefixes({ platform: 'linux', env: {} }), ['/tmp/discord-ipc-']);
  assert.deepEqual(defaultPipePrefixes({ platform: 'linux', env: { TMPDIR: '/tmp' } }), ['/tmp/discord-ipc-']);
  assert.deepEqual(defaultPipePrefixes({ platform: 'win32', env: {} }), ['\\\\.\\pipe\\discord-ipc-']);
});

test(
  'DiscordIpc finds a Flatpak Discord socket through the default Linux candidates',
  { skip: process.platform !== 'linux' },
  async (t: TestContext) => {
    const base = mkdtempSync(join(tmpdir(), 'lilt-flatpak-ipc-'));
    const runtime = join(base, 'run');
    const socketDir = join(runtime, 'app', 'com.discordapp.Discord');
    mkdirSync(socketDir, { recursive: true });
    const previousRuntime = process.env.XDG_RUNTIME_DIR;
    const previousTmp = process.env.TMPDIR;
    process.env.XDG_RUNTIME_DIR = runtime;
    process.env.TMPDIR = join(base, 'empty-tmp');
    const server = await listenPipe(join(socketDir, 'discord-ipc-0'), (frame, socket) => {
      if (frame.op === OP_HANDSHAKE) sendReady(socket);
    });
    const ipc = new DiscordIpc(CLIENT_ID, {
      log: silentLog,
      pipeCount: 2,
      retryDelayMs: 25,
      handshakeTimeoutMs: 800,
      pipeOpenTimeoutMs: 150,
    });
    t.after(async () => {
      ipc.removeAllListeners();
      ipc.stop();
      if (previousRuntime === undefined) delete process.env.XDG_RUNTIME_DIR;
      else process.env.XDG_RUNTIME_DIR = previousRuntime;
      if (previousTmp === undefined) delete process.env.TMPDIR;
      else process.env.TMPDIR = previousTmp;
      await server.close();
      rmSync(base, { recursive: true, force: true });
    });
    ipc.start();
    await waitFor(() => ipc.getStatus().connected, 'Flatpak Discord READY');
    assert.equal(ipc.getStatus().user, 'Tester');
  },
);

test('DiscordIpc handshakes, sends activities, answers pings and reconnects', async (t: TestContext) => {
  const pipe = makeTestPipePrefix('flow');
  t.after(() => pipe.cleanup());

  const onFrame = (frame: DecodedFrame, socket: net.Socket): void => {
    if (frame.op === OP_HANDSHAKE) sendReady(socket);
  };
  // Put the pipe at index 2 so pipe scanning is exercised too.
  let server = await listenPipe(`${pipe.prefix}2`, onFrame);
  const { ipc, rpcErrors } = makeIpc(t, pipe.prefix, { pipeCount: 5 });

  ipc.start();
  await waitFor(() => ipc.getStatus().connected, 'Discord READY');
  assert.equal(ipc.getStatus().user, 'Tester');

  assert.equal(server.frames.length, 1);
  assert.equal(server.frames[0]?.op, OP_HANDSHAKE);
  assert.deepEqual(server.frames[0]?.payload, { v: 1, client_id: CLIENT_ID });

  const activity = {
    type: 2 as const,
    details: 'Neon Skyline — The Example',
    state: 'Hello world',
    status_display_type: 2 as const,
  };
  assert.equal(ipc.sendActivity(activity), true);
  await waitFor(() => server.frames.length >= 2, 'SET_ACTIVITY frame');
  const set = server.frames[1]!;
  assert.equal(set.op, OP_FRAME);
  const setPayload = set.payload as { cmd: string; args: { pid: number; activity: unknown }; nonce: string };
  assert.equal(setPayload.cmd, 'SET_ACTIVITY');
  assert.equal(setPayload.args.pid, process.pid);
  assert.deepEqual(setPayload.args.activity, activity);
  assert.equal(typeof setPayload.nonce, 'string');

  // A ping that arrives in two pieces still gets a matching pong.
  const socket = server.sockets[0]!;
  const ping = encodeFrame(OP_PING, { challenge: 7 });
  socket.write(ping.subarray(0, 5));
  await sleep(15);
  socket.write(ping.subarray(5));
  await waitFor(() => server.frames.some((frame) => frame.op === OP_PONG), 'pong frame');
  const pong = server.frames.find((frame) => frame.op === OP_PONG)!;
  assert.deepEqual(pong.payload, { challenge: 7 });

  // A rejected update is reported but does not drop the connection.
  socket.write(encodeFrame(OP_FRAME, { cmd: 'SET_ACTIVITY', evt: 'ERROR', data: { code: 4000, message: 'Activity too long' } }));
  await waitFor(() => rpcErrors.length === 1, 'rpc error event');
  assert.equal(rpcErrors[0], 'Activity too long');
  assert.equal(ipc.getStatus().connected, true);

  // Clearing the activity sends an explicit null.
  assert.equal(ipc.sendActivity(null), true);
  await waitFor(() => server.frames.filter((frame) => frame.op === OP_FRAME).length >= 2, 'clear frame');
  const clear = server.frames.filter((frame) => frame.op === OP_FRAME).at(-1)!;
  assert.equal((clear.payload as { args: { activity: unknown } }).args.activity, null);

  // Discord restarts: the client notices and connects again by itself.
  await server.close();
  await waitFor(() => !ipc.getStatus().connected, 'disconnect notice');
  assert.match(ipc.getStatus().error ?? '', /closed the connection/);

  server = await listenPipe(`${pipe.prefix}2`, onFrame);
  t.after(() => server.close());
  await waitFor(() => ipc.getStatus().connected, 'reconnect handshake', 6000);
  assert.equal(server.frames[0]?.op, OP_HANDSHAKE);
  assert.equal(ipc.sendActivity(activity), true);
  await waitFor(() => server.frames.filter((frame) => frame.op === OP_FRAME).length >= 1, 'SET_ACTIVITY after reconnect');

  // A manual reconnect drops the pipe and handshakes again.
  ipc.requestReconnect();
  await waitFor(() => server.frames.filter((frame) => frame.op === OP_HANDSHAKE).length >= 2, 'manual reconnect handshake');
  await waitFor(() => ipc.getStatus().connected, 'connected after manual reconnect');
});

test('DiscordIpc reports a rejected Application ID', async (t: TestContext) => {
  const pipe = makeTestPipePrefix('reject');
  t.after(() => pipe.cleanup());
  const server = await listenPipe(`${pipe.prefix}0`, (frame, socket) => {
    if (frame.op === OP_HANDSHAKE) {
      socket.write(encodeFrame(OP_FRAME, { cmd: 'DISPATCH', evt: 'ERROR', data: { code: 4000, message: 'Invalid Client ID' } }));
    }
  });
  t.after(() => server.close());

  const { ipc } = makeIpc(t, pipe.prefix, { pipeCount: 1, retryDelayMs: 60_000 });
  ipc.start();

  await waitFor(() => ipc.getStatus().error !== null, 'rejected handshake');
  assert.equal(ipc.getStatus().connected, false);
  assert.match(ipc.getStatus().error ?? '', /rejected the Application ID: Invalid Client ID/);
});

test('DiscordIpc reports when the Discord desktop app is not running', async (t: TestContext) => {
  const pipe = makeTestPipePrefix('missing');
  t.after(() => pipe.cleanup());

  const { ipc } = makeIpc(t, pipe.prefix, { pipeCount: 2, retryDelayMs: 60_000 });
  ipc.start();

  await waitFor(() => ipc.getStatus().error !== null, 'not-running notice');
  assert.equal(ipc.getStatus().connected, false);
  assert.match(ipc.getStatus().error ?? '', /Discord desktop app not found/);
  assert.equal(ipc.sendActivity({ type: 2, details: 'a', state: 'b', status_display_type: 2 }), false);
});
