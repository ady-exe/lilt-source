import { spawn, type ChildProcess } from 'node:child_process';
import type { Log } from '../log.ts';
import type { PlaybackAction } from '../types.ts';
import type { PlaybackSource, PlaybackSourceHandlers } from './player.ts';
import { parseSmtcLine } from './smtc.ts';

type SpawnProcess = (
  command: string,
  args: string[],
  options: { windowsHide: boolean; stdio: ['pipe', 'pipe', 'pipe'] },
) => ChildProcess;

export interface NativeMediaOptions {
  helperPath: string;
  pollMs?: number;
  restartDelayMs?: number;
  commandTimeoutMs?: number;
  log?: Log;
  spawnImpl?: SpawnProcess;
  /** Human-readable platform name used in status/error messages. */
  platformName?: string;
}

interface PendingCommand {
  resolve: () => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
}

export const HELPER_STOPPED_MESSAGE = 'Windows media lookup stopped. Restarting…';

/**
 * Runs Lilt's native media helper: LiltMedia.exe on Windows (SMTC) or
 * lilt-media on Linux (MPRIS over D-Bus). The helper reads Spotify's media
 * session, writes one JSON sample per poll, and takes playback commands over
 * stdin: play/pause, next, previous and seek.
 */
export class NativeMediaProcess implements PlaybackSource {
  private readonly helperPath: string;
  private readonly pollMs: number;
  private readonly restartDelayMs: number;
  private readonly commandTimeoutMs: number;
  private readonly log: Log | null;
  private readonly spawnImpl: SpawnProcess;
  private readonly platformName: string;
  private readonly stoppedMessage: string;

  private handlers: PlaybackSourceHandlers | null = null;
  private running = false;
  private generation = 0;
  private child: ChildProcess | null = null;
  private restartTimer: NodeJS.Timeout | null = null;
  private nextCommandId = 0;
  private readonly pending = new Map<number, PendingCommand>();

  constructor(options: NativeMediaOptions) {
    this.helperPath = options.helperPath;
    this.pollMs = options.pollMs ?? 200;
    this.restartDelayMs = options.restartDelayMs ?? 800;
    this.commandTimeoutMs = options.commandTimeoutMs ?? 5000;
    this.log = options.log ?? null;
    this.spawnImpl = options.spawnImpl ?? ((command, args, spawnOptions) => spawn(command, args, spawnOptions));
    this.platformName = options.platformName ?? 'Windows';
    this.stoppedMessage = `${this.platformName} media lookup stopped. Restarting…`;
  }

  start(handlers: PlaybackSourceHandlers): void {
    if (this.running) return;
    this.running = true;
    this.handlers = handlers;
    this.launch();
  }

  stop(): void {
    this.running = false;
    this.handlers = null;
    this.generation++;
    if (this.restartTimer) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
    this.rejectPending('Lilt stopped before Spotify could answer.');
    const child = this.child;
    this.child = null;
    if (child) {
      try {
        child.stdin?.write(JSON.stringify({ id: 0, action: 'quit' }) + '\n');
      } catch {
        // The helper is already gone.
      }
      child.removeAllListeners();
      child.stdout?.removeAllListeners();
      child.stderr?.removeAllListeners();
      child.stdin?.removeAllListeners();
      try {
        child.kill();
      } catch {
        // Already exited.
      }
    }
  }

  seek(positionMs: number): Promise<void> {
    return this.command('seek', { positionMs });
  }

  control(action: PlaybackAction): Promise<void> {
    return this.command(action);
  }

  private command(action: string, extra: Record<string, unknown> = {}): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const child = this.child;
      if (!this.running || !child || !child.stdin || child.stdin.destroyed || !child.stdin.writable) {
        reject(new Error('Spotify is not connected yet. Give it a moment and try again.'));
        return;
      }
      const id = ++this.nextCommandId;
      const timer = setTimeout(() => {
        if (!this.pending.has(id)) return;
        this.pending.delete(id);
        reject(new Error('Spotify took too long to answer.'));
      }, this.commandTimeoutMs);
      timer.unref?.();
      this.pending.set(id, { resolve, reject, timer });
      try {
        child.stdin.write(JSON.stringify({ id, action, ...extra }) + '\n');
      } catch {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(new Error('Could not reach Spotify.'));
      }
    });
  }

  private rejectPending(message: string): void {
    for (const [id, entry] of [...this.pending]) {
      clearTimeout(entry.timer);
      this.pending.delete(id);
      entry.reject(new Error(message));
    }
  }

  private launch(): void {
    if (!this.running) return;
    const generation = ++this.generation;
    let child: ChildProcess;
    try {
      child = this.spawnImpl(
        this.helperPath,
        ['--poll', String(this.pollMs), '--parent', String(process.pid)],
        { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] },
      );
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      this.handleFailure(generation, `Could not start ${this.platformName} media lookup: ${detail}`);
      return;
    }
    this.child = child;

    let buffered = '';
    child.stdout?.setEncoding('utf8');
    child.stdout?.on('data', (chunk: string) => {
      if (generation !== this.generation) return;
      buffered += chunk;
      const lines = buffered.split(/\r?\n/);
      buffered = lines.pop() ?? '';
      for (const line of lines) this.handleLine(line);
    });
    child.stderr?.resume();
    child.stdin?.on('error', () => {});
    child.on('error', (error: Error) => {
      this.handleFailure(generation, `Could not start ${this.platformName} media lookup: ${error.message}`);
    });
    child.on('exit', () => {
      this.handleFailure(generation, this.stoppedMessage);
    });
  }

  private handleLine(line: string): void {
    const trimmed = line.trim();
    if (!trimmed) return;
    let raw: unknown;
    try {
      raw = JSON.parse(trimmed);
    } catch {
      this.log?.warn(`Ignoring unexpected output from the ${this.platformName} media helper.`);
      return;
    }
    if (typeof raw === 'object' && raw !== null && !Array.isArray(raw) && 'id' in raw) {
      const record = raw as Record<string, unknown>;
      const id = typeof record.id === 'number' ? record.id : -1;
      const pending = this.pending.get(id);
      if (!pending) return;
      this.pending.delete(id);
      clearTimeout(pending.timer);
      if (record.ok === true) pending.resolve();
      else pending.reject(new Error(typeof record.error === 'string' && record.error ? record.error : 'Spotify did not accept that command.'));
      return;
    }

    const event = parseSmtcLine(trimmed);
    if (!event) {
      this.log?.warn(`Ignoring unexpected output from the ${this.platformName} media helper.`);
      return;
    }
    if (!this.handlers) return;
    if (event.kind === 'ready') this.handlers.onError(null);
    else if (event.kind === 'error') this.handlers.onError(event.message);
    else this.handlers.onSample(event.sample, performance.now());
  }

  private handleFailure(generation: number, message: string): void {
    if (!this.running || generation !== this.generation) return;
    this.generation++;
    this.child = null;
    this.rejectPending(message);
    this.handlers?.onError(message);
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null;
      this.launch();
    }, this.restartDelayMs);
  }
}
