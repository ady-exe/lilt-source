import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Log } from '../log.ts';
import type { PlaybackAction, PlaybackSnapshot, PlayerUpdate, SpotifyStatus } from '../types.ts';
import { HELPER_STOPPED_MESSAGE, NativeMediaProcess } from './media.ts';
import {
  parseSmtcActionLine,
  parseSmtcLine,
  parseSmtcSeekLine,
  SMTC_POLL_MS,
  smtcActionScript,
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
  /** Play/pause, skip to the next track or go back, when the source supports it. */
  control?(action: PlaybackAction): Promise<void>;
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
    return this.runOneShot(smtcSeekCommand(positionMs), parseSmtcSeekLine, {
      label: 'seek',
      spawnFailure: 'Could not reach Spotify to change the song position.',
      timeoutFailure: 'Spotify took too long to change the song position.',
      rejectedFailure: 'Spotify could not change the song position.',
    });
  }

  /**
   * Fallback play/pause, next and previous commands using a one-shot
   * PowerShell helper. The packaged app uses the faster native helper.
   */
  control(action: PlaybackAction): Promise<void> {
    return this.runOneShot(encodedPowerShellCommand(smtcActionScript(action)), parseSmtcActionLine, {
      label: 'playback',
      spawnFailure: 'Could not reach Spotify to control playback.',
      timeoutFailure: 'Spotify took too long to answer.',
      rejectedFailure: 'Spotify did not accept that playback command.',
    });
  }

  /** Run one of the small PowerShell helpers and wait for its single JSON reply. */
  private runOneShot(
    commandInfo: { command: string; args: string[] },
    parseLine: (line: string) => SmtcSeekResult | null,
    messages: { label: string; spawnFailure: string; timeoutFailure: string; rejectedFailure: string },
  ): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const { command, args } = commandInfo;
      let child: ChildProcess;
      try {
        child = this.spawnImpl(command, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        this.log?.warn(`Could not start the Windows ${messages.label} helper: ${detail}`);
        reject(new Error(messages.spawnFailure));
        return;
      }

      let stdout = '';
      let settled = false;
      let timer: NodeJS.Timeout | null = null;

      const finish = (result: SmtcSeekResult | null, failure = messages.rejectedFailure): void => {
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
        finish(null, messages.timeoutFailure);
      }, this.seekTimeoutMs);
      timer.unref?.();

      child.stdout?.setEncoding('utf8');
      child.stdout?.on('data', (chunk: string) => {
        stdout += chunk;
      });
      // PowerShell writes progress noise to stderr; only the JSON line matters.
      child.stderr?.resume();
      child.on('error', (error: Error) => {
        this.log?.warn(`Windows ${messages.label} helper failed: ${error.message}`);
        finish(null, messages.spawnFailure);
      });
      child.on('close', (code: number | null) => {
        let parsed: SmtcSeekResult | null = null;
        for (const line of stdout.split(/\r?\n/)) {
          const trimmed = line.trim();
          if (!trimmed) continue;
          const candidate = parseLine(trimmed);
          if (candidate) parsed = candidate;
        }
        if (!parsed && code !== 0) {
          this.log?.warn(`Windows ${messages.label} helper exited with code ${code ?? 'unknown'}.`);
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
  /** Defaults to the native helper in the desktop app, or PowerShell from source. */
  source?: PlaybackSource;
  onUpdate(update: PlayerUpdate): void;
  onStatus(status: SpotifyStatus): void;
  nowEpoch?: () => number;
  /** Same monotonic clock the app uses; falls back to the sample receipt time. */
  nowMonotonic?: () => number;
  log?: Log;
}

/** A timeline jump bigger than this is treated as a seek (or stale data). */
const JUMP_TOLERANCE_MS = 1500;
/** How far a sample may sit from an in-app seek before it is treated as stale. */
const SEEK_GUARD_TOLERANCE_MS = 1200;
/** How long to ignore pre-seek samples that still carry the old timeline anchor. */
const SEEK_GUARD_MS = 2500;
/** An unexplained jump is accepted once two samples in a row agree on it. */
const JUMP_CONFIRM_MS = 1000;

interface PlaybackClock {
  trackId: string;
  positionMs: number;
  measuredAt: number;
  isPlaying: boolean;
  anchorKey: string;
}

interface SeekGuard {
  trackId: string;
  targetMs: number;
  setAtMono: number;
  expiresAtMono: number;
  anchorKey: string;
}

interface JumpCandidate {
  trackId: string;
  positionMs: number;
  atMono: number;
}

function anchorKeyOf(sample: SmtcSample): string {
  if (sample.rawPositionMs === undefined || sample.timelineUpdatedAt === undefined) return '';
  return [sample.title, sample.artist, sample.durationMs, sample.rawPositionMs, sample.timelineUpdatedAt].join('|');
}

class UnavailablePlaybackSource implements PlaybackSource {
  private readonly message: string;

  constructor(message: string) {
    this.message = message;
  }

  start(handlers: PlaybackSourceHandlers): void {
    handlers.onError(this.message);
  }

  stop(): void {}

  seek(): Promise<void> {
    return Promise.reject(new Error(this.message));
  }

  control(): Promise<void> {
    return Promise.reject(new Error(this.message));
  }
}

/** Locate the Linux MPRIS helper the same way the playback source does. */
export function findLinuxMediaHelper(): string | null {
  const helper = process.env.LILT_MEDIA_HELPER;
  const candidates = [
    helper && existsSync(helper) ? helper : '',
    join(dirname(process.execPath), 'lilt-media'),
    join(process.cwd(), 'build', 'lilt-media'),
  ];
  return candidates.find((candidate) => candidate.length > 0 && existsSync(candidate)) ?? null;
}

/** Pick the playback backend for this platform. */
export function defaultPlaybackSource(log?: Log): PlaybackSource {
  const helper = process.env.LILT_MEDIA_HELPER;
  if (process.platform === 'win32') {
    if (helper && existsSync(helper)) {
      return new NativeMediaProcess({ helperPath: helper, log, platformName: 'Windows' });
    }
    return new SmtcProcess({ log });
  }
  if (process.platform === 'linux') {
    const linuxHelper = findLinuxMediaHelper();
    if (linuxHelper) {
      return new NativeMediaProcess({ helperPath: linuxHelper, log, platformName: 'Linux' });
    }
    return new UnavailablePlaybackSource(
      'The Linux media helper (lilt-media) was not found. Run Lilt from the Linux release package, or build the helper from source with "npm run build:linux-media".',
    );
  }
  return new UnavailablePlaybackSource('Spotify playback reading is only supported on Windows and Linux right now.');
}

/**
 * Keeps the latest playback state from the local source. Every sample is
 * stamped with the monotonic time at which its position was measured, so the
 * rest of Lilt can extrapolate the lyric clock between samples.
 *
 * Spotify's SMTC timeline is refreshed in bursts and can briefly keep an old
 * position right after a seek. The player therefore ignores pre-seek samples
 * that still carry the old timeline anchor, and only accepts an unexplained
 * jump once two samples agree on it. That keeps lyrics locked to the song even
 * while scrubbing or pressing next/previous.
 */
export class LocalPlayer {
  private readonly source: PlaybackSource;
  private readonly onUpdate: (update: PlayerUpdate) => void;
  private readonly onStatus: (status: SpotifyStatus) => void;
  private readonly nowEpoch: () => number;
  private readonly nowMonotonic: (() => number) | null;

  private started = false;
  private status: SpotifyStatus = { detected: false, error: null };
  private clock: PlaybackClock | null = null;
  private lastSnapshot: PlaybackSnapshot | null = null;
  private seekGuard: SeekGuard | null = null;
  private jumpCandidate: JumpCandidate | null = null;

  constructor(options: LocalPlayerOptions) {
    this.source = options.source ?? defaultPlaybackSource(options.log);
    this.onUpdate = options.onUpdate;
    this.onStatus = options.onStatus;
    this.nowEpoch = options.nowEpoch ?? (() => Date.now());
    this.nowMonotonic = options.nowMonotonic ?? null;
  }

  private monoNow(): number {
    return this.nowMonotonic ? this.nowMonotonic() : performance.now();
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

  /** Start the playback helper again, for example after Spotify was restarted. */
  restart(): void {
    if (!this.started) return;
    this.source.stop();
    this.clock = null;
    this.lastSnapshot = null;
    this.seekGuard = null;
    this.jumpCandidate = null;
    this.source.start({
      onSample: (sample, receivedAtMono) => this.handleSample(sample, receivedAtMono),
      onError: (message) => this.handleError(message),
    });
  }

  /** Ask the playback source to jump to a new position in the current track. */
  async seek(positionMs: number): Promise<void> {
    await this.source.seek(positionMs);
    const nowMono = this.monoNow();
    const clock = this.clock;
    const snapshot = this.lastSnapshot;
    if (!clock || !snapshot) return;
    // Spotify may take a moment to publish the new timeline. Keep following
    // the requested position until a fresh sample confirms it, so the old
    // sample cannot pull the lyric or progress bar back.
    this.seekGuard = {
      trackId: clock.trackId,
      targetMs: positionMs,
      setAtMono: nowMono,
      expiresAtMono: nowMono + SEEK_GUARD_MS,
      anchorKey: clock.anchorKey,
    };
    this.jumpCandidate = null;
    this.clock = { ...clock, positionMs, measuredAt: nowMono };
    const moved: PlaybackSnapshot = { ...snapshot, progressMs: positionMs, measuredAt: nowMono };
    this.lastSnapshot = moved;
    this.onUpdate({ kind: 'track', snapshot: moved });
  }

  /** Play/pause, next or previous through Spotify's media session. */
  control(action: PlaybackAction): Promise<void> {
    if (!this.source.control) {
      return Promise.reject(new Error('Spotify playback controls are not available in this build.'));
    }
    return this.source.control(action);
  }

  private handleSample(sample: SmtcSample, receivedAtMono: number): void {
    // The helper took a sample a moment before its line reached us; shift
    // measuredAt back by that transport delay so the position stays honest.
    const transportDelayMs = Math.min(5000, Math.max(0, this.nowEpoch() - sample.sampledAt));
    const arrivalMono = this.nowMonotonic ? this.nowMonotonic() : receivedAtMono;
    const measuredAt = arrivalMono - transportDelayMs;
    this.setStatus({ detected: sample.found, error: null });

    const update = updateFromSample(sample, measuredAt);
    if (update.kind !== 'track') {
      this.clock = null;
      this.lastSnapshot = null;
      this.seekGuard = null;
      this.jumpCandidate = null;
      this.onUpdate(update);
      return;
    }

    const snapshot = update.snapshot;
    const trackId = `${snapshot.track.artist}|${snapshot.track.title}|${snapshot.track.durationMs}`;
    const playing = snapshot.isPlaying;
    const anchorKey = anchorKeyOf(sample);
    const nowMono = arrivalMono;

    if (this.seekGuard) {
      const guard = this.seekGuard;
      if (guard.trackId !== trackId || nowMono >= guard.expiresAtMono) {
        this.seekGuard = null;
      } else {
        const expectedNow = guard.targetMs + (playing ? Math.max(0, nowMono - guard.setAtMono) : 0);
        const candidateNow = sample.positionMs + (playing ? Math.max(0, nowMono - measuredAt) : 0);
        if (!anchorKey || anchorKey === guard.anchorKey) {
          // Still the old timeline. Wait for Spotify to publish the new spot.
          if (Math.abs(candidateNow - expectedNow) > SEEK_GUARD_TOLERANCE_MS) return;
          this.seekGuard = null;
        } else {
          // A new timeline anchor means Spotify has processed the seek.
          this.seekGuard = null;
        }
      }
    }

    const last = this.clock;
    let accept = !last || last.trackId !== trackId || last.isPlaying !== playing;
    if (!accept && last) {
      const predicted = last.positionMs + (last.isPlaying ? Math.max(0, measuredAt - last.measuredAt) : 0);
      const jump = Math.abs(snapshot.progressMs - predicted);
      if (anchorKey && anchorKey !== last.anchorKey) {
        accept = true;
      } else if (jump <= JUMP_TOLERANCE_MS) {
        accept = true;
      } else {
        const candidate = this.jumpCandidate;
        if (
          candidate &&
          candidate.trackId === trackId &&
          nowMono - candidate.atMono <= JUMP_CONFIRM_MS &&
          Math.abs(snapshot.progressMs - candidate.positionMs) <= JUMP_TOLERANCE_MS
        ) {
          accept = true;
        } else {
          this.jumpCandidate = { trackId, positionMs: snapshot.progressMs, atMono: nowMono };
          return;
        }
      }
    }

    if (!accept) return;
    this.jumpCandidate = null;
    this.clock = {
      trackId,
      positionMs: snapshot.progressMs,
      measuredAt,
      isPlaying: playing,
      anchorKey,
    };
    this.lastSnapshot = snapshot;
    this.onUpdate(update);
  }

  private handleError(message: string | null): void {
    if (message === null) {
      this.setStatus({ detected: this.status.detected, error: null });
      return;
    }
    // While the helper is unavailable there is no playback to show.
    this.clock = null;
    this.lastSnapshot = null;
    this.seekGuard = null;
    this.jumpCandidate = null;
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
