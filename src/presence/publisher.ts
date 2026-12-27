import type { ActivityPayload, ActivityResult } from './activity.ts';

/** The part of DiscordIpc the publisher needs; easy to fake in tests. */
export interface PresenceSender {
  sendActivity(activity: ActivityPayload | null): boolean;
}

export interface PresencePublisherOptions {
  sender: PresenceSender;
  /** Discord accepts five activity updates per rolling window. */
  maxUpdates?: number;
  windowMs?: number;
  /** Minimum gap between two sends; spreading five updates over 20 s is one every 4 s. */
  minIntervalMs?: number;
  /** Re-send when the progress bar's start time drifts by more than this (a seek). */
  driftThresholdMs?: number;
  now?: () => number;
}

export interface PublisherStatus {
  sentInWindow: number;
  maxUpdates: number;
  windowMs: number;
  minIntervalMs: number;
  lastSentAt: number | null;
  /** When the next queued update is allowed, or null if it can go out now or nothing is waiting. */
  nextAllowedAt: number | null;
  pending: boolean;
  waitingForConnection: boolean;
}

export const DEFAULT_MAX_UPDATES = 5;
export const DEFAULT_WINDOW_MS = 20_100;
export const DEFAULT_MIN_INTERVAL_MS = 4_000;
const DEFAULT_DRIFT_THRESHOLD_MS = 1000;

/**
 * Earliest time at or after `nowEpochMs` when another send fits Discord's
 * limits: at most `maxUpdates` in any rolling `windowMs`, and at least
 * `minIntervalMs` after the previous send. Spreading updates out avoids the
 * bursts that make Discord's client throttle or drop presence changes.
 */
export function earliestAllowedSendAt(
  history: readonly number[],
  nowEpochMs: number,
  maxUpdates: number = DEFAULT_MAX_UPDATES,
  windowMs: number = DEFAULT_WINDOW_MS,
  minIntervalMs: number = DEFAULT_MIN_INTERVAL_MS,
): number {
  const past = history.filter((sent) => sent <= nowEpochMs).sort((a, b) => a - b);
  let at = nowEpochMs;
  for (;;) {
    let next = at;
    const last = past[past.length - 1];
    if (last !== undefined && next - last < minIntervalMs) next = last + minIntervalMs;
    const recent = past.filter((sent) => next - sent < windowMs);
    if (recent.length >= maxUpdates) {
      const freeing = recent[recent.length - maxUpdates];
      if (freeing !== undefined) next = Math.max(next, freeing + windowMs);
    }
    if (next === at) return at;
    at = next;
  }
}

/**
 * Sends the newest desired presence to Discord while respecting its limit of
 * five updates per 20 seconds and spacing sends at least four seconds apart.
 *
 * The lyric planner groups upcoming lines and spreads them out so a slot is
 * normally free when the next block starts. This class is the safety net: if
 * a slot is open the newest desired activity goes out at once, and if several
 * changes still pass while no slot is free they are skipped and the next slot
 * sends whatever is current *then* — never a stale backlog.
 */
export class PresencePublisher {
  private readonly sender: PresenceSender;
  private readonly maxUpdates: number;
  private readonly windowMs: number;
  private readonly minIntervalMs: number;
  private readonly driftThresholdMs: number;
  private readonly now: () => number;

  private desired: ActivityResult | null = null;
  private connected = false;
  private sentAt: number[] = [];
  private lastSignature: string | null = null;
  private lastStartEpochMs: number | null = null;
  private lastSentAt: number | null = null;
  private timer: NodeJS.Timeout | null = null;

  constructor(options: PresencePublisherOptions) {
    this.sender = options.sender;
    this.maxUpdates = options.maxUpdates ?? DEFAULT_MAX_UPDATES;
    this.windowMs = options.windowMs ?? DEFAULT_WINDOW_MS;
    this.minIntervalMs = options.minIntervalMs ?? DEFAULT_MIN_INTERVAL_MS;
    this.driftThresholdMs = options.driftThresholdMs ?? DEFAULT_DRIFT_THRESHOLD_MS;
    this.now = options.now ?? Date.now;
  }

  /** Replace what should be on Discord. Pass null to clear the activity. */
  setDesired(update: ActivityResult | null): void {
    this.desired = update;
    this.pump();
  }

  /** Call when Discord's pipe finishes its handshake. */
  handleConnected(): void {
    this.connected = true;
    // Discord does not remember the previous activity after a reconnect.
    this.lastSignature = null;
    this.lastStartEpochMs = null;
    this.pump();
  }

  handleDisconnected(): void {
    this.connected = false;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  stop(): void {
    this.connected = false;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  /** Send times that still count against the rate limit, oldest first. */
  getRecentSends(): number[] {
    const now = this.now();
    return this.sentAt.filter((sent) => now - sent < this.windowMs);
  }

  /** Clear the activity immediately on shutdown, bypassing queued timers. */
  clearImmediately(): void {
    this.stop();
    this.desired = null;
    const now = this.now();
    if (this.sender.sendActivity(null)) {
      this.sentAt.push(now);
      this.lastSentAt = now;
      this.lastSignature = null;
      this.lastStartEpochMs = null;
    }
  }

  getStatus(): PublisherStatus {
    const now = this.now();
    const recent = this.sentAt.filter((sent) => now - sent < this.windowMs);
    const due = this.connected && this.isDue(now);
    const allowedAt = earliestAllowedSendAt(
      recent,
      now,
      this.maxUpdates,
      this.windowMs,
      this.minIntervalMs,
    );
    return {
      sentInWindow: recent.length,
      maxUpdates: this.maxUpdates,
      windowMs: this.windowMs,
      minIntervalMs: this.minIntervalMs,
      lastSentAt: this.lastSentAt,
      // Only meaningful while the newest update is still waiting for a slot.
      nextAllowedAt: due && allowedAt > now ? allowedAt : null,
      pending: due || this.timer !== null,
      waitingForConnection: this.desired !== null && !this.connected,
    };
  }

  private isDue(now: number): boolean {
    if (!this.desired) return this.lastSignature !== null;
    if (this.lastSignature === null || this.desired.signature !== this.lastSignature) return true;
    if (
      this.desired.startEpochMs !== null &&
      this.lastStartEpochMs !== null &&
      Math.abs(this.desired.startEpochMs - this.lastStartEpochMs) > this.driftThresholdMs
    ) {
      return true;
    }
    return false;
  }

  private pump(): void {
    if (!this.connected) return;

    const now = this.now();
    this.sentAt = this.sentAt.filter((sent) => now - sent < this.windowMs);

    if (!this.isDue(now)) {
      // The newest activity is already on Discord; nothing needs a slot.
      if (this.timer) {
        clearTimeout(this.timer);
        this.timer = null;
      }
      return;
    }

    const allowedAt = earliestAllowedSendAt(
      this.sentAt,
      now,
      this.maxUpdates,
      this.windowMs,
      this.minIntervalMs,
    );
    if (allowedAt > now) {
      this.schedule(allowedAt - now);
      return;
    }

    this.sendNow(now);
  }

  private schedule(delayMs: number): void {
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.pump();
    }, Math.max(1, Math.ceil(delayMs)));
  }

  private sendNow(now: number): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    const payload = this.desired ? this.desired.payload : null;
    const sent = this.sender.sendActivity(payload);
    if (!sent) return;

    this.sentAt.push(now);
    this.lastSentAt = now;

    if (this.desired) {
      this.lastSignature = this.desired.signature;
      this.lastStartEpochMs = this.desired.startEpochMs;
    } else {
      this.lastSignature = null;
      this.lastStartEpochMs = null;
    }
  }
}
