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
  /** Re-send when the progress bar's start time drifts by more than this (a seek). */
  driftThresholdMs?: number;
  now?: () => number;
}

export interface PublisherStatus {
  sentInWindow: number;
  maxUpdates: number;
  windowMs: number;
  lastSentAt: number | null;
  /** When the next queued update is allowed, or null if nothing is waiting. */
  nextAllowedAt: number | null;
  pending: boolean;
  waitingForConnection: boolean;
}

const DEFAULT_MAX_UPDATES = 5;
const DEFAULT_WINDOW_MS = 20_100;
const DEFAULT_DRIFT_THRESHOLD_MS = 1000;

/**
 * Sends the newest desired presence to Discord while respecting its limit of
 * five updates per 20 seconds.
 *
 * When a slot is available the current desired activity goes out immediately.
 * If several lyric lines pass while no slot is free, they are skipped and the
 * next slot sends whatever line is current *then* — never a stale backlog.
 */
export class PresencePublisher {
  private readonly sender: PresenceSender;
  private readonly maxUpdates: number;
  private readonly windowMs: number;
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

  getStatus(): PublisherStatus {
    const now = this.now();
    const recent = this.sentAt.filter((sent) => now - sent < this.windowMs);
    const due = this.connected && this.isDue(now);
    const nextSlot = recent.length >= this.maxUpdates ? (recent[0] ?? now) + this.windowMs : null;
    return {
      sentInWindow: recent.length,
      maxUpdates: this.maxUpdates,
      windowMs: this.windowMs,
      lastSentAt: this.lastSentAt,
      // Only meaningful while the newest update is still waiting for a slot.
      nextAllowedAt: due ? nextSlot : null,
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

    if (!this.isDue(now)) return;

    if (this.sentAt.length >= this.maxUpdates) {
      this.schedule((this.sentAt[0] ?? now) + this.windowMs - now);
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
