import { spawn, type ChildProcess } from 'node:child_process';
import type { Log } from '../log.ts';
import type { PlayerUpdate, SpotifyStatus } from '../types.ts';
import {
  parseSmtcLine,
  parseSmtcSeekLine,
  SMTC_POLL_MS,
  smtcHelperScript,
  smtcSeekScript,
  updateFromSample,
  type SmtcSample,
  type SmtcSeekResult,
} from './smtc.ts';

export interface PlaybackSourceHandlers {
  /** A fresh sample from the Spotify desktop app's media session. */
  onSample(sample: SmtcSample, receivedAtMono: number): void;
  /** A problem with the source, or null once it is healthy again. */
  onError(message: string | null): void;
}

/** Where playback samples come from. Easy to fake in tests. */
export interface PlaybackSource {
  start(handlers: PlaybackSourceHandlers): void;
  stop(): void;
  /** Ask the player to jump to a position in the current track. */
  seek(positionMs: number): Promise<void>;
}

type SpawnProcess = (
  command: string,
  args: string[],
  options: { windowsHide: boolean; stdio: ['ignore', 'pipe', 'pipe'] },
) => ChildProcess;

export interface SmtcProcessOptions {
  /** How often the helper reads Windows' media session. */
  pollMs?: number;
  /** How long to wait before starting the helper again after it stops. */
  restartDelayMs?: number;
  /** How long a one-shot seek may take before it is abandoned. */
  seekTimeoutMs?: number;
  log?: Log;
  spawnImpl?: SpawnProcess;
}

/**
 * Command line for a PowerShell script. The script is passed base64-encoded
 * (UTF-16LE, as -EncodedCommand expects) so no temporary file is needed.
 */
function encodedPowerShellCommand(script: string): { command: string; args: string[] } {
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  return {
    command: 'powershell.exe',
    args: ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
  };
}

/** Command line for the long-running PowerShell SMTC sampling helper. */
export function smtcCommand(
  pollMs: number = SMTC_POLL_MS,
  parentPid: number = process.pid,
): { command: string; args: string[] } {
  return encodedPowerShellCommand(smtcHelperScript(pollMs, parentPid));
}

/** Command line for the one-shot PowerShell SMTC seek helper. */
export function smtcSeekCommand(positionMs: number): { command: string; args: string[] } {
  return encodedPowerShellCommand(smtcSeekScript(positionMs));
}

const HELPER_STOPPED_MESSAGE = 'Windows media lookup stopped. Restarting…';

/**
 * Runs the PowerShell SMTC helper and turns its JSON lines into samples.
 * If the helper exits unexpectedly it is started again a moment later.
 */
export class SmtcProcess implements PlaybackSource {
  private readonly pollMs: number;
  private readonly restartDelayMs: number;
  private readonly seekTimeoutMs: number;
  private readonly log: Log | null;
  private readonly spawnImpl: SpawnProcess;

  private handlers: PlaybackSourceHandlers | null = null;
  private running = false;
  private generation = 0;
  private child: ChildProcess | null = null;
  private restartTimer: NodeJS.Timeout | null = null;
  private readonly activeSeeks = new Map<ChildProcess, (message: string) => void>();

  constructor(options: SmtcProcessOptions = {}) {
    this.pollMs = options.pollMs ?? SMTC_POLL_MS;
    this.restartDelayMs = options.restartDelayMs ?? 1500;
    this.seekTimeoutMs = options.seekTimeoutMs ?? 10_000;
    this.log = options.log ?? null;
    this.spawnImpl = options.spawnImpl ?? ((command, args, spawnOptions) => spawn(command, args, spawnOptions));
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
    const child = this.child;
    this.child = null;
    if (child) {
      child.removeAllListeners();
      child.stdout?.removeAllListeners();
      child.stderr?.removeAllListeners();
      try {
        child.kill();
      } catch {
        // The helper is already gone.
      }
    }
    for (const [seekChild, cancel] of [...this.activeSeeks]) {
      cancel('Lilt stopped before the song could move.');
      seekChild.removeAllListeners();
      seekChild.stdout?.removeAllListeners();
      seekChild.stderr?.removeAllListeners();
      try {
        seekChild.kill();
      } catch {
        // The seek helper is already gone.
      }
    }
    this.activeSeeks.clear();
  }

  /**
   * Jump to a position in the current track with a one-shot PowerShell
   * helper. Each call is independent of the sampling helper, so seeking works
   * even while the polling loop is between samples.
   */
  seek(positionMs: number): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const { command, args } = smtcSeekCommand(positionMs);
      let child: ChildProcess;
      try {
        child = this.spawnImpl(command, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        this.log?.warn(`Could not start the Windows seek helper: ${detail}`);
        reject(new Error('Could not reach Spotify to change the song position.'));
        return;
      }

      let stdout = '';
      let settled = false;
      let timer: NodeJS.Timeout | null = null;

      const finish = (result: SmtcSeekResult | null, failure = 'Spotify could not change the song position.'): void => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        this.activeSeeks.delete(child);
        if (result?.ok) resolve();
        else reject(new Error(result ? result.error : failure));
      };

      this.activeSeeks.set(child, (message) => finish(null, message));

      timer = setTimeout(() => {
        try {
          child.kill();
        } catch {
          // The helper is already gone.
        }
        finish(null, 'Spotify took too long to change the song position.');
      }, this.seekTimeoutMs);
      timer.unref?.();

      child.stdout?.setEncoding('utf8');
      child.stdout?.on('data', (chunk: string) => {
        stdout += chunk;
      });
      // PowerShell progress noise arrives on stderr; only the JSON line matters.
      child.stderr?.resume();
      child.on('error', (error: Error) => {
        this.log?.warn(`Windows seek helper failed: ${error.message}`);
        finish(null, 'Could not reach Spotify to change the song position.');
      });
      child.on('close', (code: number | null) => {
        let parsed: SmtcSeekResult | null = null;
        for (const line of stdout.split(/\r?\n/)) {
          const trimmed = line.trim();
          if (!trimmed) continue;
          const candidate = parseSmtcSeekLine(trimmed);
          if (candidate) parsed = candidate;
        }
        if (!parsed && code !== 0) {
          this.log?.warn(`Windows seek helper exited with code ${code ?? 'unknown'}.`);
        }
        finish(parsed);
      });
    });
  }

  private launch(): void {
    if (!this.running) return;
    const generation = ++this.generation;
    const { command, args } = smtcCommand(this.pollMs);

    let child: ChildProcess;
    try {
      child = this.spawnImpl(command, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      this.handleFailure(generation, `Could not start Windows media lookup: ${detail}`);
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
    // PowerShell errors are reported through JSON lines; stderr only holds
    // noise such as CLIXML progress records, so it is intentionally ignored.
    child.stderr?.resume();
    child.on('error', (error: Error) => {
      this.handleFailure(generation, `Could not start Windows media lookup: ${error.message}`);
    });
    child.on('exit', () => {
      this.handleFailure(generation, HELPER_STOPPED_MESSAGE);
    });
  }

  private handleLine(line: string): void {
    const trimmed = line.trim();
    if (!trimmed) return;
    const event = parseSmtcLine(trimmed);
    if (!event) {
      this.log?.warn('Ignoring unexpected output from the Windows media helper.');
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
    this.handlers?.onError(message);
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null;
      this.launch();
    }, this.restartDelayMs);
  }
}

export interface LocalPlayerOptions {
  /** Defaults to the real PowerShell helper. */
  source?: PlaybackSource;
  onUpdate(update: PlayerUpdate): void;
  onStatus(status: SpotifyStatus): void;
  nowEpoch?: () => number;
  log?: Log;
}

/**
 * Keeps the latest playback state from the local source. Every sample is
 * stamped with the monotonic time at which its position was measured, so the
 * rest of Lilt can extrapolate the lyric clock between samples.
 */
export class LocalPlayer {
  private readonly source: PlaybackSource;
  private readonly onUpdate: (update: PlayerUpdate) => void;
  private readonly onStatus: (status: SpotifyStatus) => void;
  private readonly nowEpoch: () => number;

  private started = false;
  private status: SpotifyStatus = { detected: false, error: null };

  constructor(options: LocalPlayerOptions) {
    this.source = options.source ?? new SmtcProcess({ log: options.log });
    this.onUpdate = options.onUpdate;
    this.onStatus = options.onStatus;
    this.nowEpoch = options.nowEpoch ?? (() => Date.now());
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    this.source.start({
      onSample: (sample, receivedAtMono) => this.handleSample(sample, receivedAtMono),
      onError: (message) => this.handleError(message),
    });
  }

  stop(): void {
    if (!this.started) return;
    this.started = false;
    this.source.stop();
  }

  /** Ask the playback source to jump to a new position in the current track. */
  seek(positionMs: number): Promise<void> {
    return this.source.seek(positionMs);
  }

  private handleSample(sample: SmtcSample, receivedAtMono: number): void {
    // The helper took the sample a moment before its line reached us; shift
    // measuredAt back by that transport delay so the position stays honest.
    const transportDelayMs = Math.min(5000, Math.max(0, this.nowEpoch() - sample.sampledAt));
    const measuredAt = receivedAtMono - transportDelayMs;
    this.setStatus({ detected: sample.found, error: null });
    this.onUpdate(updateFromSample(sample, measuredAt));
  }

  private handleError(message: string | null): void {
    if (message === null) {
      this.setStatus({ detected: this.status.detected, error: null });
      return;
    }
    // While the helper is unavailable there is no playback to show.
    this.setStatus({ detected: false, error: message });
    this.onUpdate({ kind: 'nothing' });
  }

  private setStatus(status: SpotifyStatus): void {
    if (status.detected === this.status.detected && status.error === this.status.error) return;
    this.status = status;
    this.onStatus(status);
  }

  getStatus(): SpotifyStatus {
    return { ...this.status };
  }
}
