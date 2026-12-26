import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { parseLrc } from '../src/lyrics/lrc.ts';
import {
  buildActivity,
  shouldDeferArtworkChange,
  type ActivityPayload,
  type ActivityResult,
} from '../src/presence/activity.ts';
import { LyricGrouper } from '../src/presence/planner.ts';
import { DEFAULT_MAX_UPDATES, DEFAULT_WINDOW_MS, PresencePublisher } from '../src/presence/publisher.ts';

const INSTRUMENTAL = '♪ ♪';
const TICK_MS = 100;
const LINE_STEP_MS = 3000;
const LINE_COUNT = 48;
const DURATION_MS = LINE_COUNT * LINE_STEP_MS + 5000;

function stamp(timeMs: number): string {
  const minutes = String(Math.floor(timeMs / 60_000)).padStart(2, '0');
  const seconds = String(Math.floor((timeMs % 60_000) / 1000)).padStart(2, '0');
  return `[${minutes}:${seconds}.00]`;
}

/** A 28-character lyric every three seconds: dense enough to need grouping. */
const LRC = Array.from(
  { length: LINE_COUNT },
  (_, index) => `${stamp(index * LINE_STEP_MS)}${`Line ${index} `.padEnd(28, 'x')}`,
).join('\n');

interface SendRecord {
  at: number;
  text: string;
  payload: ActivityPayload;
}

interface SimulationResult {
  sends: SendRecord[];
  maxWaitMs: number;
  totalWaitMs: number;
  maxInWindow: number;
  violations: number;
  deferredTicks: number;
}

/**
 * Play the sheet through the real grouper, activity builder and publisher on a
 * mocked clock. Artwork appears at the given elapsed times (ms since the start)
 * while ticks continue every 100 ms, as they do in the app. With `defer` off
 * the artwork change is passed straight to the publisher; with it on, the app's
 * shouldDeferArtworkChange gate applies.
 */
function simulate(t: TestContext, artAtMs: readonly number[], defer: boolean): SimulationResult {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });

  const start = Date.now();
  const lines = parseLrc(LRC);
  const grouper = new LyricGrouper();
  const sends: SendRecord[] = [];
  let desiredText = '';
  let artVersion = 0;
  const artTimes = [...artAtMs].sort((a, b) => a - b);

  const publisher = new PresencePublisher({
    sender: {
      sendActivity(payload: ActivityPayload | null): boolean {
        if (!payload) return true;
        sends.push({ at: Date.now(), text: desiredText, payload });
        return true;
      },
    },
    maxUpdates: DEFAULT_MAX_UPDATES,
    windowMs: DEFAULT_WINDOW_MS,
  });
  publisher.handleConnected();

  let lastPresence: ActivityResult | null = null;
  let deferredTicks = 0;
  let awaiting = false;
  let freezeStart = 0;
  let maxWaitMs = 0;
  let totalWaitMs = 0;

  try {
    for (let elapsed = 0; elapsed <= DURATION_MS; elapsed += TICK_MS) {
      assert.equal(Date.now(), start + elapsed, 'the mocked clock advances one tick at a time');

      while (artTimes.length > 0 && (artTimes[0] ?? Infinity) <= elapsed) {
        artTimes.shift();
        artVersion++;
      }

      const nowEpochMs = Date.now();
      const lyrics = grouper.textFor(lines, elapsed, DURATION_MS, INSTRUMENTAL, nowEpochMs, publisher.getRecentSends(), true);
      const desired = buildActivity({
        track: {
          id: 'sim',
          kind: 'track',
          title: 'Sim Song',
          artist: 'Sim Artist',
          album: 'Sim Album',
          artworkUrl: artVersion > 0 ? `https://art.test/${artVersion}.jpg` : '',
          url: 'https://open.spotify.com/search/Sim',
          durationMs: DURATION_MS,
          isLocal: false,
        },
        isPlaying: true,
        positionMs: elapsed,
        nowEpochMs,
        line: lyrics,
        listenButton: true,
        links: true,
        instrumentalText: INSTRUMENTAL,
        statusDisplay: 'lyric',
      });

      const recent = publisher.getRecentSends().length;
      if (defer && shouldDeferArtworkChange(lastPresence, desired, recent)) {
        deferredTicks++;
      } else {
        lastPresence = desired;
        desiredText = lyrics;
        publisher.setDesired(desired);
      }

      const lastSend = sends[sends.length - 1];
      if (!lastSend || lastSend.text !== lyrics) {
        if (!awaiting) {
          awaiting = true;
          freezeStart = elapsed;
        }
      } else if (awaiting) {
        awaiting = false;
        const waitMs = elapsed - freezeStart;
        maxWaitMs = Math.max(maxWaitMs, waitMs);
        totalWaitMs += waitMs;
      }

      if (elapsed < DURATION_MS) t.mock.timers.tick(TICK_MS);
    }
  } finally {
    publisher.stop();
    t.mock.timers.reset();
  }

  let maxInWindow = 0;
  let violations = 0;
  for (const send of sends) {
    const inWindow = sends.filter((other) => other.at <= send.at && send.at - other.at < DEFAULT_WINDOW_MS).length;
    maxInWindow = Math.max(maxInWindow, inWindow);
    if (inWindow > DEFAULT_MAX_UPDATES) violations++;
  }

  return { sends, maxWaitMs, totalWaitMs, maxInWindow, violations, deferredTicks };
}

test('artwork arriving mid-song is deferred so the next lyric never waits for a slot', (t) => {
  // Lines every three seconds send at 0, 3, 6 and 9 s. A cover lookup that
  // finishes at 10 s would take the fifth slot, filling the window until
  // 20.1 s — and the line at 15 s would freeze on screen for 5.1 s. Deferring
  // the cosmetic artwork change lets it ride along with the 12 s lyric.
  const naive = simulate(t, [10_000], false);
  const deferred = simulate(t, [10_000], true);

  assert.ok(naive.maxWaitMs >= 5000, `the unprotected artwork send stalls a lyric for ${naive.maxWaitMs} ms`);
  assert.equal(deferred.maxWaitMs, 0, 'with artwork deferred no lyric ever waits for a slot');
  assert.equal(deferred.totalWaitMs, 0);

  assert.ok(deferred.deferredTicks > 0, 'the artwork change waited');
  assert.equal(deferred.sends.length, naive.sends.length, 'deferral costs no extra updates overall');
  assert.equal(deferred.maxInWindow, DEFAULT_MAX_UPDATES);
  assert.equal(naive.maxInWindow, DEFAULT_MAX_UPDATES);
  assert.equal(deferred.violations, 0);
  assert.equal(naive.violations, 0);

  // The artwork goes out attached to an essential update, not on its own.
  const firstArt = (result: SimulationResult) =>
    result.sends.find((send) => send.payload.assets?.large_image === 'https://art.test/1.jpg');
  const naiveArt = firstArt(naive);
  const deferredArt = firstArt(deferred);
  assert.ok(naiveArt);
  assert.ok(deferredArt);
  assert.equal(naiveArt.at, 10_000, 'the unprotected send goes out immediately and carries only the artwork');
  assert.ok(deferredArt.at >= 12_000, 'the deferred artwork waits for the next lyric update');
  assert.notEqual(deferredArt.text, deferred.sends[deferred.sends.indexOf(deferredArt) - 1]?.text, 'that update changes the lyric too');
  assert.ok(
    naive.sends.filter((send) => send.at > 10_000 && send.at < 20_000).length === 0,
    'the naive window is full after the artwork send until 20.1 s',
  );
});

test('several artwork changes during one song still cost no lyric delay', (t) => {
  const artTimes = [10_000, 25_000, 40_000];
  const naive = simulate(t, artTimes, false);
  const deferred = simulate(t, artTimes, true);

  assert.ok(naive.maxWaitMs >= 5000, `unprotected artwork sends stall lyrics for up to ${naive.maxWaitMs} ms`);
  assert.equal(deferred.maxWaitMs, 0);
  assert.equal(deferred.totalWaitMs, 0);
  assert.equal(deferred.violations, 0);
  assert.equal(deferred.maxInWindow, DEFAULT_MAX_UPDATES);
  assert.equal(deferred.sends.length, naive.sends.length);

  // Every artwork arrives attached to a lyric update, and the last one is not lost.
  assert.equal(deferred.sends[deferred.sends.length - 1]?.payload.assets?.large_image, 'https://art.test/3.jpg');
});

test('without artwork events the baseline sheet already has no waits or violations', (t) => {
  const baseline = simulate(t, [], true);
  assert.equal(baseline.maxWaitMs, 0);
  assert.equal(baseline.violations, 0);
  assert.equal(baseline.maxInWindow, DEFAULT_MAX_UPDATES);
  assert.ok(baseline.sends.length > 0);
});
