import assert from 'node:assert/strict';
import { mock, test, type TestContext } from 'node:test';
import type { ActivityPayload, ActivityResult } from '../src/presence/activity.ts';
import {
  DEFAULT_MIN_INTERVAL_MS,
  DEFAULT_WINDOW_MS,
  PresencePublisher,
  earliestAllowedSendAt,
  type PresenceSender,
} from '../src/presence/publisher.ts';

class FakeSender implements PresenceSender {
  sent: Array<ActivityPayload | null> = [];
  attempts = 0;
  ok = true;

  sendActivity(activity: ActivityPayload | null): boolean {
    this.attempts++;
    if (!this.ok) return false;
    this.sent.push(activity);
    return true;
  }

  get tags(): Array<string | null> {
    return this.sent.map((activity) => (activity ? activity.state : null));
  }
}

function activity(tag: string, startEpochMs: number | null = null): ActivityResult {
  return {
    payload: { type: 2, details: 'Details', state: tag, status_display_type: 2 },
    signature: `sig:${tag}`,
    startEpochMs,
  };
}

function setup(
  t: TestContext,
  options: { windowMs?: number; maxUpdates?: number; minIntervalMs?: number; driftThresholdMs?: number } = {},
): { sender: FakeSender; clock: { now: number }; publisher: PresencePublisher } {
  mock.timers.enable({ apis: ['setTimeout'] });
  const sender = new FakeSender();
  const clock = { now: 1000 };
  const publisher = new PresencePublisher({
    sender,
    now: () => clock.now,
    // Window behaviour is tested on its own here; the four-second spacing
    // tests below turn it on (or use the default).
    windowMs: options.windowMs ?? 1000,
    maxUpdates: options.maxUpdates ?? 5,
    minIntervalMs: options.minIntervalMs ?? 0,
    driftThresholdMs: options.driftThresholdMs ?? 1000,
  });
  t.after(() => {
    publisher.stop();
    mock.timers.reset();
  });
  return { sender, clock, publisher };
}

test('waits for Discord, then sends immediately and dedupes identical updates', (t) => {
  const { sender, publisher } = setup(t);

  publisher.setDesired(activity('a'));
  assert.equal(sender.sent.length, 0);
  assert.equal(publisher.getStatus().waitingForConnection, true);

  publisher.handleConnected();
  assert.deepEqual(sender.tags, ['a']);
  assert.equal(publisher.getStatus().waitingForConnection, false);
  assert.equal(publisher.getStatus().sentInWindow, 1);

  publisher.setDesired(activity('a'));
  assert.equal(sender.attempts, 1, 'the same signature should not be sent twice');

  publisher.setDesired(activity('b'));
  assert.deepEqual(sender.tags, ['a', 'b']);
});

test('allows five updates per window, then sends only the newest line when a slot frees up', (t) => {
  const { sender, clock, publisher } = setup(t);
  publisher.handleConnected();

  for (const tag of ['a', 'b', 'c', 'd', 'e']) publisher.setDesired(activity(tag));
  assert.deepEqual(sender.tags, ['a', 'b', 'c', 'd', 'e']);

  publisher.setDesired(activity('f'));
  assert.equal(sender.sent.length, 5, 'the sixth update must wait');

  let status = publisher.getStatus();
  assert.equal(status.sentInWindow, 5);
  assert.equal(status.pending, true);
  assert.equal(status.nextAllowedAt, 2000);
  assert.equal(status.lastSentAt, 1000);

  // Lines pass while the window is full: they are skipped, never queued up.
  publisher.setDesired(activity('g'));
  publisher.setDesired(activity('h'));
  clock.now = 1999;
  mock.timers.tick(998);
  assert.equal(sender.sent.length, 5);

  clock.now = 2000;
  mock.timers.tick(2);
  assert.deepEqual(sender.tags, ['a', 'b', 'c', 'd', 'e', 'h']);

  status = publisher.getStatus();
  assert.equal(status.pending, false);
  assert.equal(status.sentInWindow, 1);
  assert.equal(status.nextAllowedAt, null);
  assert.equal(status.lastSentAt, 2000);

  // The window has room again, so the next real change goes out at once.
  publisher.setDesired(activity('i'));
  assert.deepEqual(sender.tags, ['a', 'b', 'c', 'd', 'e', 'h', 'i']);
});

test('sends an update that was queued behind a full window after the oldest slot expires', (t) => {
  const { sender, clock, publisher } = setup(t);
  publisher.handleConnected();

  for (const tag of ['a', 'b', 'c', 'd', 'e']) publisher.setDesired(activity(tag));
  publisher.setDesired(activity('f'));
  assert.equal(sender.sent.length, 5);

  clock.now = 2000;
  mock.timers.tick(1000);
  assert.deepEqual(sender.tags.at(-1), 'f');

  clock.now = 2001;
  publisher.setDesired(activity('g'));
  assert.equal(sender.tags.at(-1), 'g', 'only one slot in the window was freed');
  assert.equal(publisher.getStatus().sentInWindow, 2);
});

test('resends when the progress bar start drifts by more than a second (a seek)', (t) => {
  const { sender, publisher } = setup(t);
  publisher.handleConnected();

  publisher.setDesired(activity('line', 100_000));
  assert.equal(sender.sent.length, 1);

  publisher.setDesired(activity('line', 100_500));
  assert.equal(sender.sent.length, 1, 'small drift is ignored');

  publisher.setDesired(activity('line', 101_500));
  assert.equal(sender.sent.length, 2, 'a seek of more than a second is sent');

  publisher.setDesired(activity('line', 101_500));
  assert.equal(sender.sent.length, 2);

  publisher.setDesired(activity('line', 100_200));
  assert.equal(sender.sent.length, 3, 'seeking back is drift too');
});

test('waits while disconnected and resends the current activity after reconnecting', (t) => {
  const { sender, publisher } = setup(t);
  publisher.handleConnected();
  publisher.setDesired(activity('a'));
  assert.deepEqual(sender.tags, ['a']);

  publisher.handleDisconnected();
  publisher.setDesired(activity('b'));
  assert.deepEqual(sender.tags, ['a']);
  assert.equal(publisher.getStatus().waitingForConnection, true);

  publisher.handleConnected();
  assert.deepEqual(sender.tags, ['a', 'b']);

  // Discord forgets activities across a reconnect, so the same update is sent again.
  publisher.handleDisconnected();
  publisher.handleConnected();
  assert.deepEqual(sender.tags, ['a', 'b', 'b']);
});

test('reconnect respects the rate limit window', (t) => {
  const { sender, clock, publisher } = setup(t);
  publisher.handleConnected();
  for (const tag of ['a', 'b', 'c', 'd', 'e']) publisher.setDesired(activity(tag));

  publisher.handleDisconnected();
  publisher.handleConnected();
  assert.equal(sender.sent.length, 5, 'nothing is sent while the window is full');

  clock.now = 2000;
  mock.timers.tick(1000);
  assert.equal(sender.tags.at(-1), 'e');
  assert.equal(sender.sent.length, 6);
});

test('clears the activity once and does not repeat the clear', (t) => {
  const { sender, publisher } = setup(t);
  publisher.handleConnected();
  publisher.setDesired(activity('a'));
  assert.deepEqual(sender.tags, ['a']);

  publisher.setDesired(null);
  assert.deepEqual(sender.tags, ['a', null]);

  publisher.setDesired(null);
  assert.equal(sender.sent.length, 2);

  publisher.handleDisconnected();
  publisher.handleConnected();
  assert.equal(sender.sent.length, 2, 'a fresh connection has nothing to clear');
});

test('a failed send does not use up a rate limit slot and is retried', (t) => {
  const { sender, publisher } = setup(t);
  sender.ok = false;
  publisher.handleConnected();
  publisher.setDesired(activity('a'));

  assert.equal(sender.attempts, 1);
  assert.equal(publisher.getStatus().sentInWindow, 0);

  sender.ok = true;
  publisher.setDesired(activity('a'));
  assert.equal(sender.attempts, 2);
  assert.deepEqual(sender.tags, ['a']);
  assert.equal(publisher.getStatus().sentInWindow, 1);
});

test('old sends drop out of the status count without needing a new update', (t) => {
  const { clock, publisher } = setup(t);
  publisher.handleConnected();
  publisher.setDesired(activity('a'));
  assert.equal(publisher.getStatus().sentInWindow, 1);

  clock.now = 2500;
  assert.equal(publisher.getStatus().sentInWindow, 0);
  assert.equal(publisher.getStatus().pending, false);
});

test('getRecentSends reports only the sends still inside the rate limit window', (t) => {
  const { publisher, clock } = setup(t);
  publisher.handleConnected();

  clock.now = 1000;
  publisher.setDesired(activity('a'));
  clock.now = 1300;
  publisher.setDesired(activity('b'));
  assert.deepEqual(publisher.getRecentSends(), [1000, 1300]);

  clock.now = 1999;
  assert.deepEqual(publisher.getRecentSends(), [1000, 1300]);
  clock.now = 2000;
  assert.deepEqual(publisher.getRecentSends(), [1300], 'the send from exactly one window ago has expired');

  publisher.setDesired(null);
  assert.deepEqual(publisher.getRecentSends(), [1300, 2000]);
  clock.now = 3000;
  assert.deepEqual(publisher.getRecentSends(), []);
});

test('stop cancels a queued update', (t) => {
  const { sender, clock, publisher } = setup(t);
  publisher.handleConnected();
  for (const tag of ['a', 'b', 'c', 'd', 'e']) publisher.setDesired(activity(tag));
  publisher.setDesired(activity('f'));
  assert.equal(sender.sent.length, 5);

  clock.now = 5000;
  publisher.stop();
  mock.timers.tick(5000);
  assert.equal(sender.sent.length, 5);
});

test('earliestAllowedSendAt honours both the four-second spacing and the rolling window', () => {
  assert.equal(DEFAULT_MIN_INTERVAL_MS, 4000);
  assert.equal(earliestAllowedSendAt([], 1000), 1000);
  assert.equal(earliestAllowedSendAt([0], 1000), 4000, 'a recent send pushes the next one out');
  assert.equal(earliestAllowedSendAt([0], 1000, 5, DEFAULT_WINDOW_MS, 0), 1000, 'spacing can be turned off');

  // Five sends four seconds apart fill the 20.1 s window: the sixth waits for
  // the oldest to expire rather than the four-second gap.
  const history = [0, 4000, 8000, 12_000, 16_000];
  assert.equal(earliestAllowedSendAt(history, 16_000), DEFAULT_WINDOW_MS);
  assert.equal(earliestAllowedSendAt(history, 20_100), 20_100, 'the oldest send has just expired');
  assert.equal(earliestAllowedSendAt(history, 19_000), DEFAULT_WINDOW_MS, 'the window, not the gap, is binding');
});

test('spaces updates at least four seconds apart by default', (t) => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const sender = new FakeSender();
  const clock = { now: 10_000 };
  const publisher = new PresencePublisher({ sender, now: () => clock.now });
  t.after(() => {
    publisher.stop();
    mock.timers.reset();
  });
  publisher.handleConnected();

  publisher.setDesired(activity('a'));
  assert.deepEqual(sender.tags, ['a']);

  publisher.setDesired(activity('b'));
  assert.deepEqual(sender.tags, ['a'], 'the next change waits for the four-second gap');
  let status = publisher.getStatus();
  assert.equal(status.minIntervalMs, DEFAULT_MIN_INTERVAL_MS);
  assert.equal(status.pending, true);
  assert.equal(status.nextAllowedAt, 14_000);
  assert.equal(status.lastSentAt, 10_000);

  clock.now = 13_999;
  mock.timers.tick(3999);
  assert.deepEqual(sender.tags, ['a']);

  clock.now = 14_000;
  mock.timers.tick(1);
  assert.deepEqual(sender.tags, ['a', 'b']);

  // While the gap is waiting the newest change wins; earlier ones are skipped.
  publisher.setDesired(activity('c'));
  publisher.setDesired(activity('d'));
  clock.now = 18_000;
  mock.timers.tick(4000);
  assert.deepEqual(sender.tags, ['a', 'b', 'd']);
  assert.deepEqual(publisher.getRecentSends(), [10_000, 14_000, 18_000]);
  status = publisher.getStatus();
  assert.equal(status.pending, false);
  assert.equal(status.nextAllowedAt, null);
});

test('keeps five updates per window when the four-second gap is satisfied', (t) => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const sender = new FakeSender();
  const clock = { now: 0 };
  const publisher = new PresencePublisher({ sender, now: () => clock.now });
  t.after(() => {
    publisher.stop();
    mock.timers.reset();
  });
  publisher.handleConnected();

  for (const [tag, at] of [
    ['a', 0],
    ['b', 4_000],
    ['c', 8_000],
    ['d', 12_000],
    ['e', 16_000],
  ] as const) {
    clock.now = at;
    publisher.setDesired(activity(tag));
  }
  assert.deepEqual(sender.tags, ['a', 'b', 'c', 'd', 'e']);

  publisher.setDesired(activity('f'));
  assert.equal(sender.sent.length, 5, 'the sixth update must wait for the window');
  let status = publisher.getStatus();
  assert.equal(status.pending, true);
  assert.equal(status.nextAllowedAt, DEFAULT_WINDOW_MS, 'the earliest send expires before the four-second gap does');

  clock.now = DEFAULT_WINDOW_MS - 1;
  mock.timers.tick(4099);
  assert.equal(sender.sent.length, 5);

  clock.now = DEFAULT_WINDOW_MS;
  mock.timers.tick(1);
  assert.deepEqual(sender.tags, ['a', 'b', 'c', 'd', 'e', 'f']);

  // The gap still applies after the window sent: the next send is four seconds after f.
  publisher.setDesired(activity('g'));
  status = publisher.getStatus();
  assert.equal(status.nextAllowedAt, DEFAULT_WINDOW_MS + DEFAULT_MIN_INTERVAL_MS);
});

test('reconnect respects the four-second spacing too', (t) => {
  const { sender, clock, publisher } = setup(t, { windowMs: DEFAULT_WINDOW_MS, minIntervalMs: 4000 });
  publisher.handleConnected();
  clock.now = 1000;
  publisher.setDesired(activity('a'));
  assert.deepEqual(sender.tags, ['a']);

  clock.now = 2000;
  publisher.handleDisconnected();
  publisher.handleConnected();
  assert.deepEqual(sender.tags, ['a'], 'the resend waits for the gap');
  assert.equal(publisher.getStatus().nextAllowedAt, 5000);

  clock.now = 4999;
  mock.timers.tick(2999);
  assert.deepEqual(sender.tags, ['a']);
  clock.now = 5000;
  mock.timers.tick(1);
  assert.deepEqual(sender.tags, ['a', 'a']);
});

test('cancels a queued wait when the desired activity matches what was last sent', (t) => {
  const { sender, clock, publisher } = setup(t, { minIntervalMs: 4000 });
  publisher.handleConnected();
  clock.now = 1000;
  publisher.setDesired(activity('a'));
  publisher.setDesired(activity('b'));
  assert.equal(publisher.getStatus().pending, true);

  clock.now = 1500;
  publisher.setDesired(activity('a'));
  assert.deepEqual(sender.tags, ['a']);
  assert.equal(publisher.getStatus().pending, false, 'nothing is waiting any more');
  assert.equal(publisher.getStatus().nextAllowedAt, null);

  clock.now = 10_000;
  mock.timers.tick(10_000);
  assert.deepEqual(sender.tags, ['a'], 'the cancelled timer does not send later');
});

test('clearImmediately clears once, bypassing a queued wait and cancelling it', (t) => {
  const { sender, clock, publisher } = setup(t, { windowMs: DEFAULT_WINDOW_MS, minIntervalMs: 4000 });
  publisher.handleConnected();
  clock.now = 1000;
  publisher.setDesired(activity('a'));
  publisher.setDesired(activity('b'));
  assert.deepEqual(sender.tags, ['a']);
  assert.equal(publisher.getStatus().pending, true);

  clock.now = 2000;
  publisher.clearImmediately();
  assert.deepEqual(sender.tags, ['a', null], 'the clear goes out at once instead of waiting for b');
  assert.equal(publisher.getStatus().pending, false);
  assert.equal(publisher.getStatus().waitingForConnection, false);
  assert.equal(publisher.getStatus().lastSentAt, 2000);
  assert.deepEqual(publisher.getRecentSends(), [1000, 2000]);

  clock.now = 10_000;
  mock.timers.tick(10_000);
  assert.deepEqual(sender.tags, ['a', null], 'the cancelled update never fires after the clear');
});
