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
import {
  DEFAULT_MAX_UPDATES,
  DEFAULT_MIN_INTERVAL_MS,
  DEFAULT_WINDOW_MS,
  PresencePublisher,
} from '../src/presence/publisher.ts';

const INSTRUMENTAL = '♪ ♪';
const TICK_MS = 100;
const LINE_STEP_MS = 4100;
const LINE_COUNT = 48;
const DURATION_MS = LINE_COUNT * LINE_STEP_MS + 5000;

function stamp(timeMs: number): string {
  const minutes = String(Math.floor(timeMs / 60_000)).padStart(2, '0');
  const seconds = String(Math.floor((timeMs % 60_000) / 1000)).padStart(2, '0');
  const hundredths = String(Math.floor((timeMs % 1000) / 10)).padStart(2, '0');
  return `[${minutes}:${seconds}.${hundredths}]`;
}

// A 28-character lyric every 4.1 s: each line fills the one 34-code-point card
// line by itself, and the gap is just wide enough for five spaced updates per
// 20.1 s window without ever waiting for a slot.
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
  spacingViolations: number;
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
    minIntervalMs: DEFAULT_MIN_INTERVAL_MS,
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
  let spacingViolations = 0;
  for (let index = 0; index < sends.length; index++) {
    const send = sends[index];
    if (!send) continue;
    const inWindow = sends.filter((other) => other.at <= send.at && send.at - other.at < DEFAULT_WINDOW_MS).length;
    maxInWindow = Math.max(maxInWindow, inWindow);
    if (inWindow > DEFAULT_MAX_UPDATES) violations++;
    const previous = sends[index - 1];
    if (previous && send.at - previous.at < DEFAULT_MIN_INTERVAL_MS) spacingViolations++;
  }

  return { sends, maxWaitMs, totalWaitMs, maxInWindow, violations, spacingViolations, deferredTicks };
}

test('artwork arriving mid-song is deferred so the next lyric never waits for a slot', (t) => {
  // Lines every 4.1 s send at 0, 4.1, 8.2, 12.3 ... s. Without deferral the
  // artwork arriving at 10 s goes out at 12.2 s, only 0.1 s before the next
  // line is due, pushing that line back by almost four seconds (and every
  // line after it). Deferring the cosmetic artwork change lets it ride along
  // with the 12.3 s lyric instead.
  const naive = simulate(t, [10_000], false);
  const deferred = simulate(t, [10_000], true);

  assert.ok(naive.maxWaitMs >= 3000, `the unprotected artwork send stalls a lyric for ${naive.maxWaitMs} ms`);
  assert.equal(deferred.maxWaitMs, 0, 'with artwork deferred no lyric ever waits for a slot');
  assert.equal(deferred.totalWaitMs, 0);

  assert.ok(deferred.deferredTicks > 0, 'the artwork change waited');
  assert.ok(deferred.sends.length <= naive.sends.length, 'deferral never costs extra updates');
  assert.equal(deferred.maxInWindow, DEFAULT_MAX_UPDATES);
  assert.equal(naive.maxInWindow, DEFAULT_MAX_UPDATES);
  assert.equal(deferred.violations, 0);
  assert.equal(naive.violations, 0);
  assert.equal(deferred.spacingViolations, 0, 'deferred sends are at least four seconds apart');
  assert.equal(naive.spacingViolations, 0, 'the publisher never sends two updates less than four seconds apart');

  // The artwork goes out attached to an essential update, not on its own.
  const firstArt = (result: SimulationResult) =>
    result.sends.find((send) => send.payload.assets?.large_image === 'https://art.test/1.jpg');
  const naiveArt = firstArt(naive);
  const deferredArt = firstArt(deferred);
  assert.ok(naiveArt);
  assert.ok(deferredArt);
  assert.equal(naiveArt.at, 12_200, 'the unprotected send waits only for the four-second gap, then carries just the artwork');
  assert.equal(deferredArt.at, 12_300, 'the deferred artwork waits for the next lyric update');
  assert.notEqual(
    deferredArt.text,
    deferred.sends[deferred.sends.indexOf(deferredArt) - 1]?.text,
    'that update changes the lyric too',
  );
});

test('several artwork changes during one song still cost no lyric delay', (t) => {
  const artTimes = [10_000, 25_000, 40_000];
  const naive = simulate(t, artTimes, false);
  const deferred = simulate(t, artTimes, true);

  assert.ok(naive.maxWaitMs >= 3000, `unprotected artwork sends stall lyrics for up to ${naive.maxWaitMs} ms`);
  assert.equal(deferred.maxWaitMs, 0);
  assert.equal(deferred.totalWaitMs, 0);
  assert.equal(deferred.violations, 0);
  assert.equal(deferred.spacingViolations, 0);
  assert.equal(naive.spacingViolations, 0);
  assert.equal(deferred.maxInWindow, DEFAULT_MAX_UPDATES);
  assert.ok(deferred.sends.length <= naive.sends.length);

  // Every artwork arrives attached to a lyric update, and the last one is not lost.
  assert.equal(deferred.sends[deferred.sends.length - 1]?.payload.assets?.large_image, 'https://art.test/3.jpg');
});

test('without artwork events the baseline sheet already has no waits or violations', (t) => {
  const baseline = simulate(t, [], true);
  assert.equal(baseline.maxWaitMs, 0);
  assert.equal(baseline.violations, 0);
  assert.equal(baseline.spacingViolations, 0);
  assert.equal(baseline.maxInWindow, DEFAULT_MAX_UPDATES);
  assert.equal(baseline.sends.length, LINE_COUNT, 'one update per lyric line');
  assert.equal(baseline.deferredTicks, 0);
});
