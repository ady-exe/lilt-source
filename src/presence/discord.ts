import { EventEmitter } from 'node:events';
import net from 'node:net';
import { posix } from 'node:path';
import type { Log } from '../log.ts';
import type { DiscordStatus } from '../types.ts';
import type { ActivityPayload } from './activity.ts';

const OP_HANDSHAKE = 0;
const OP_FRAME = 1;
const OP_CLOSE = 2;
const OP_PING = 3;
const OP_PONG = 4;

const MAX_FRAME_BYTES = 16 * 1024 * 1024;

export function encodeFrame(op: number, payload: unknown): Buffer {
  return encodeRawFrame(op, JSON.stringify(payload));
}

function encodeRawFrame(op: number, json: string): Buffer {
  const body = Buffer.from(json, 'utf8');
  const frame = Buffer.allocUnsafe(8 + body.length);
  frame.writeUInt32LE(op, 0);
  frame.writeUInt32LE(body.length, 4);
  body.copy(frame, 8);
  return frame;
}

export interface DecodedFrame {
  op: number;
  json: string;
  payload: unknown;
}

/** Split a byte stream into Discord IPC frames: <op:u32le><length:u32le><json>. */
export function decodeFrames(buffer: Buffer): { frames: DecodedFrame[]; rest: Buffer } {
  const frames: DecodedFrame[] = [];
  let offset = 0;

  while (buffer.length - offset >= 8) {
    const op = buffer.readUInt32LE(offset);
    const length = buffer.readUInt32LE(offset + 4);
    if (length > MAX_FRAME_BYTES) throw new Error('Discord sent an oversized frame.');
    if (buffer.length - offset - 8 < length) break;

    const json = buffer.subarray(offset + 8, offset + 8 + length).toString('utf8');
    let payload: unknown = null;
    try {
      payload = JSON.parse(json);
    } catch {
      payload = null;
    }
    frames.push({ op, json, payload });
    offset += 8 + length;
  }

  return { frames, rest: buffer.subarray(offset) };
}

/**
 * Candidate Unix IPC socket prefixes on Linux/macOS: native Discord in the
 * runtime directory, Flatpak Discord app directories, Snap Discord and the
 * traditional /tmp fallback. Deduplicated in priority order.
 */
export function defaultPipePrefixes(
  options: { platform?: NodeJS.Platform; env?: NodeJS.ProcessEnv } = {},
): string[] {
  const platform = options.platform ?? process.platform;
  const env = options.env ?? process.env;
  if (platform === 'win32') return ['\\\\.\\pipe\\discord-ipc-'];
  const prefixes: string[] = [];
  const add = (prefix: string): void => {
    if (prefix && !prefixes.includes(prefix)) prefixes.push(prefix);
  };
  const xdg = env.XDG_RUNTIME_DIR;
  if (xdg) add(posix.join(xdg, 'discord-ipc-'));
  if (env.TMPDIR) add(posix.join(env.TMPDIR, 'discord-ipc-'));
  if (platform === 'linux' && xdg) {
    for (const app of ['com.discordapp.Discord', 'com.discordapp.DiscordCanary', 'com.discordapp.DiscordPTB']) {
      add(posix.join(xdg, 'app', app, 'discord-ipc-'));
    }
    for (const snap of ['snap.discord', 'snap.discord-canary']) {
      add(posix.join(xdg, snap, 'discord-ipc-'));
    }
  }
  add('/tmp/discord-ipc-');
  return prefixes;
}

/** The first/default Discord IPC prefix for backward compatibility. */
export function defaultPipePrefix(): string {
  return defaultPipePrefixes()[0] ?? '/tmp/discord-ipc-';
}

export interface DiscordIpcOptions {
  log?: Log;
  /** Override for tests, e.g. "\\\\.\\pipe\\my-test-". The pipe number is appended. */
  pipePrefix?: string;
  /** Full list of candidate prefixes to scan in order (defaults to platform paths). */
  pipePrefixes?: string[];
  pipeCount?: number;
  /** How long to wait for Discord to answer the handshake. */
  handshakeTimeoutMs?: number;
  /** Delay before reconnecting when Discord is missing or drops the pipe. */
  retryDelayMs?: number;
  /** How long to wait for one candidate pipe to accept a connection. */
  pipeOpenTimeoutMs?: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function errorMessageFrom(payload: unknown): string | null {
  if (!isRecord(payload)) return typeof payload === 'string' ? payload : null;
  const data = isRecord(payload.data) ? payload.data : payload;
  if (typeof data.message === 'string' && data.message.trim()) return data.message.trim();
  if (typeof data.code === 'string' || typeof data.code === 'number') return `Error ${String(data.code)}`;
  return null;
}

/**
 * Minimal Discord Rich Presence client over Discord's local IPC pipe.
 *
 * It connects to the running Discord desktop app, performs the handshake once
 * with the app's client ID, and then sends SET_ACTIVITY frames. If Discord is
 * not running or restarts, it keeps retrying every few seconds and emits
 * "status" events so the rest of Lilt can react.
 */
export class DiscordIpc extends EventEmitter {
  private readonly clientId: string;
  private readonly log: Log | null;
  private readonly pipePrefixes: string[];
  private readonly pipeCount: number;
  private readonly handshakeTimeoutMs: number;
  private readonly retryDelayMs: number;
  private readonly pipeOpenTimeoutMs: number;

  private socket: net.Socket | null = null;
  private buffer: Buffer = Buffer.alloc(0);
  private state: 'idle' | 'connecting' | 'connected' = 'idle';
  private stopped = true;
  private retryTimer: NodeJS.Timeout | null = null;
  private handshakeTimer: NodeJS.Timeout | null = null;
  private attempt = 0;
  private nonce = 0;
  private status: DiscordStatus = { connected: false, user: null, error: null };

  constructor(clientId: string, options: DiscordIpcOptions = {}) {
    super();
    this.clientId = clientId;
    this.log = options.log ?? null;
    this.pipePrefixes =
      options.pipePrefixes ?? (options.pipePrefix ? [options.pipePrefix] : defaultPipePrefixes());
    this.pipeCount = options.pipeCount ?? 10;
    this.handshakeTimeoutMs = options.handshakeTimeoutMs ?? 5000;
    this.retryDelayMs = options.retryDelayMs ?? 5000;
    this.pipeOpenTimeoutMs = options.pipeOpenTimeoutMs ?? 600;
  }

  getStatus(): DiscordStatus {
    return this.status;
  }

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.attempt++;
    this.beginConnect();
  }

  stop(): void {
    this.stopped = true;
    this.attempt++;
    this.clearRetry();
    this.teardownSocket();
    this.state = 'idle';
  }

  /** Drop the current pipe (if any) and try to connect again right away. */
  requestReconnect(): void {
    if (this.stopped) return;
    this.clearRetry();
    this.attempt++;
    this.teardownSocket();
    this.state = 'idle';
    this.beginConnect();
  }

  /**
   * Send or clear the activity. Returns false when Discord is not connected;
   * the caller can try again later. Passing null clears the activity.
   */
  sendActivity(activity: ActivityPayload | null): boolean {
    if (this.state !== 'connected' || !this.socket || this.socket.destroyed) return false;
    const message = {
      cmd: 'SET_ACTIVITY',
      args: { pid: process.pid, activity },
      nonce: String(++this.nonce),
    };
    try {
      return this.write(this.socket, encodeFrame(OP_FRAME, message));
    } catch {
      return false;
    }
  }

  private setStatus(status: DiscordStatus): void {
    this.status = status;
    this.emit('status', status);
  }

  private beginConnect(): void {
    if (this.stopped || this.state !== 'idle') return;
    this.state = 'connecting';
    const attempt = ++this.attempt;
    this.setStatus({ connected: false, user: null, error: null });

    void this.openPipe().then((socket) => {
      if (this.stopped || attempt !== this.attempt) {
        socket?.destroy();
        return;
      }
      if (!socket) {
        this.state = 'idle';
        this.setStatus({
          connected: false,
          user: null,
          error: 'Discord desktop app not found. Open Discord to go live.',
        });
        this.scheduleRetry();
        return;
      }
      this.attachSocket(socket);
    });
  }

  private async openPipe(): Promise<net.Socket | null> {
    for (const prefix of this.pipePrefixes) {
      for (let index = 0; index < this.pipeCount; index++) {
        const path = `${prefix}${index}`;
        const socket = await this.tryPipe(path);
        if (socket) return socket;
      }
    }
    return null;
  }

  private tryPipe(path: string): Promise<net.Socket | null> {
    return new Promise((resolve) => {
      const socket = net.createConnection(path);
      let settled = false;

      const finish = (connected: boolean): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        socket.removeListener('connect', onConnect);
        socket.removeListener('error', onError);
        if (connected) {
          // Keep a no-op listener until attachSocket adds its real one.
          socket.on('error', () => {});
          resolve(socket);
        } else {
          socket.on('error', () => {});
          socket.destroy();
          resolve(null);
        }
      };
      const onConnect = (): void => finish(true);
      const onError = (): void => finish(false);
      const timer = setTimeout(() => finish(false), this.pipeOpenTimeoutMs);

      socket.once('connect', onConnect);
      socket.once('error', onError);
    });
  }

  private attachSocket(socket: net.Socket): void {
    this.socket = socket;
    this.buffer = Buffer.alloc(0);
    this.state = 'connecting';
    socket.setNoDelay(true);

    socket.on('data', (chunk: Buffer) => this.onData(socket, chunk));
    socket.on('error', (error: Error) => {
      this.handleSocketClosed(socket, `Discord connection error: ${error.message}`);
    });
    socket.on('close', () => {
      this.handleSocketClosed(socket, 'Discord closed the connection.');
    });

    try {
      this.write(socket, encodeFrame(OP_HANDSHAKE, { v: 1, client_id: this.clientId }));
    } catch (error) {
      this.handleSocketClosed(socket, error instanceof Error ? error.message : 'Could not write to Discord.');
      return;
    }

    this.handshakeTimer = setTimeout(() => {
      if (this.socket === socket && this.state !== 'connected') {
        this.handleSocketClosed(socket, 'Discord did not answer the handshake in time.');
      }
    }, this.handshakeTimeoutMs);
  }

  private onData(socket: net.Socket, chunk: Buffer): void {
    if (socket !== this.socket) return;
    this.buffer = Buffer.concat([this.buffer, chunk]);

    let decoded: { frames: DecodedFrame[]; rest: Buffer };
    try {
      decoded = decodeFrames(this.buffer);
    } catch (error) {
      this.log?.warn(error instanceof Error ? error.message : 'Discord sent an unreadable frame.');
      this.handleSocketClosed(socket, 'Discord sent an unreadable message.');
      return;
    }
    this.buffer = decoded.rest;

    for (const frame of decoded.frames) {
      if (socket !== this.socket) return;

      if (frame.op === OP_PING) {
        this.write(socket, encodeRawFrame(OP_PONG, frame.json));
        continue;
      }
      if (frame.op === OP_CLOSE) {
        const detail = errorMessageFrom(frame.payload);
        this.handleSocketClosed(socket, detail ? `Discord closed the connection: ${detail}` : 'Discord closed the connection.');
        return;
      }
      if (frame.op !== OP_FRAME || !isRecord(frame.payload)) continue;

      const event = typeof frame.payload.evt === 'string' ? frame.payload.evt : null;

      if (event === 'READY') {
        this.onReady(frame.payload);
      } else if (event === 'ERROR') {
        const message = errorMessageFrom(frame.payload) ?? 'Discord rejected the request.';
        if (this.state !== 'connected') {
          this.handleSocketClosed(socket, `Discord rejected the Application ID: ${message}`);
          return;
        }
        this.log?.warn(`Discord RPC error: ${message}`);
        this.emit('rpcError', message);
      }
    }
  }

  private onReady(payload: Record<string, unknown>): void {
    if (this.state === 'connected') return;
    if (this.handshakeTimer) {
      clearTimeout(this.handshakeTimer);
      this.handshakeTimer = null;
    }
    this.state = 'connected';

    const data = isRecord(payload.data) ? payload.data : {};
    const user = isRecord(data.user) ? data.user : {};
    const name =
      (typeof user.global_name === 'string' && user.global_name.trim()) ||
      (typeof user.username === 'string' && user.username.trim()) ||
      null;

    this.log?.info(`Connected to Discord${name ? ` as ${name}` : ''}.`);
    this.setStatus({ connected: true, user: name, error: null });
  }

  private handleSocketClosed(socket: net.Socket, message: string): void {
    if (socket !== this.socket) return;
    this.teardownSocket();
    this.state = 'idle';
    this.log?.warn(message);
    this.setStatus({ connected: false, user: null, error: message });
    if (!this.stopped) this.scheduleRetry();
  }

  private teardownSocket(): void {
    if (this.handshakeTimer) {
      clearTimeout(this.handshakeTimer);
      this.handshakeTimer = null;
    }
    const socket = this.socket;
    this.socket = null;
    this.buffer = Buffer.alloc(0);
    if (socket) {
      socket.removeAllListeners();
      socket.on('error', () => {});
      socket.destroy();
    }
  }

  private scheduleRetry(delayMs: number = this.retryDelayMs): void {
    if (this.stopped || this.retryTimer) return;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      this.attempt++;
      this.state = 'idle';
      this.beginConnect();
    }, delayMs);
  }

  private clearRetry(): void {
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
  }

  private write(socket: net.Socket, frame: Buffer): boolean {
    if (socket.destroyed || !socket.writable) return false;
    socket.write(frame);
    return true;
  }
}
