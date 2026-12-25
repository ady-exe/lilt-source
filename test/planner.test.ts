import assert from 'node:assert/strict';
import test from 'node:test';
import { parseLrc } from '../src/lyrics/lrc.ts';
import { MAX_LYRIC_TEXT } from '../src/presence/activity.ts';
import {
  LyricGrouper,
  buildLyricUnits,
  earliestSendAt,
  findLyricUnitIndex,
  joinLyricText,
  planLyricBlock,
  type LyricUnit,
} from '../src/presence/planner.ts';
import { DEFAULT_MAX_UPDATES, DEFAULT_WINDOW_MS } from '../src/presence/publisher.ts';

const EPOCH = 1_700_000_000_000;
const INSTRUMENTAL = '♪ ♪';

function lineText(index: number, length = 8): string {
  return `L${index + 1}`.padEnd(length, 'x');
}

function unitsFromLrc(source: string, durationMs: number, instrumentalText = INSTRUMENTAL): LyricUnit[] {
  return buildLyricUnits(parseLrc(source), durationMs, instrumentalText);
}

function everyLine(stepMs: number, textLength = 8): string {
  const stamp = (ms: number) => {
    const minutes = String(Math.floor(ms / 60_000)).padStart(2, '0');
    const seconds = String(Math.floor((ms % 60_000) / 1000)).padStart(2, '0');
    return `[${minutes}:${seconds}.00]`;
  };
  return Array.from({ length: 48 }, (_, index) => `${stamp(index * stepMs)}${lineText(index, textLength)}`).join('\n');
}

interface SimulatedBlock {
  startIndex: number;
  endIndex: number;
  text: string;
  sendAt: number;
}

/**
 * Play a sheet through the planner the way the app does: at the first line of
 * every block plan the next block, and insist that the update slot is free.
 */
function play(
  units: readonly LyricUnit[],
  startEpoch = EPOCH,
  initialHistory: number[] = [],
): { blocks: SimulatedBlock[]; sends: number[] } {
  const sends: number[] = [];
  const blocks: SimulatedBlock[] = [];
  let index = 0;

  while (index < units.length) {
    const unit = units[index];
    assert.ok(unit);
    const now = startEpoch + unit.startMs;
    const history = [...initialHistory, ...sends].filter((sent) => now - sent < DEFAULT_WINDOW_MS);
    const choice = planLyricBlock(units, unit.startMs, now, history);
    assert.ok(choice, `no plan at unit ${index}`);
    assert.equal(choice.startIndex, index, `block should start at the current unit ${index}`);
    assert.equal(choice.sendAtEpochMs, now, `the slot for unit ${index} should be free`);
    assert.ok(choice.endIndex >= index, 'a block always covers at least its first unit');
    assert.ok(choice.text.length > 0);

    const inWindow = [...history, now].filter((sent) => now - sent < DEFAULT_WINDOW_MS).length;
    assert.ok(inWindow <= DEFAULT_MAX_UPDATES, `rate limit exceeded at unit ${index}: ${inWindow} sends queued`);

    sends.push(now);
    blocks.push({ startIndex: index, endIndex: choice.endIndex, text: choice.text, sendAt: now });
    index = choice.endIndex + 1;
  }

  return { blocks, sends };
}

test('buildLyricUnits covers intros, breaks, duplicate timestamps and the track end', () => {
  const units = unitsFromLrc(
    [
      '[00:02.00]First',
      '[00:05.00]',
      '[00:08.00]',
      '[00:10.00]First at ten',
      '[00:10.00]Second at ten',
      '[00:12.00]Third',
    ].join('\n'),
    20_000,
  );

  assert.deepEqual(units, [
    { startMs: 0, endMs: 2000, text: '♪ ♪' },
    { startMs: 2000, endMs: 5000, text: 'First' },
    { startMs: 5000, endMs: 10_000, text: '♪ ♪' },
    { startMs: 10_000, endMs: 12_000, text: 'Second at ten' },
    { startMs: 12_000, endMs: 20_000, text: 'Third' },
  ]);

  const noLyrics = buildLyricUnits([], 20_000, '   ');
  assert.deepEqual(noLyrics, [{ startMs: 0, endMs: 20_000, text: '♪ ♪' }]);

  const unknownLength = buildLyricUnits([{ timeMs: 1000, text: ' Late  line ' }], 0, '~');
  assert.deepEqual(unknownLength, [
    { startMs: 0, endMs: 1000, text: '~' },
    { startMs: 1000, endMs: Number.POSITIVE_INFINITY, text: 'Late line' },
  ]);

  // Lines after the end of the track are never active.
  const lateOnly = buildLyricUnits([{ timeMs: 30_000, text: 'Too late' }], 20_000, '♪ ♪');
  assert.deepEqual(lateOnly, [{ startMs: 0, endMs: 20_000, text: '♪ ♪' }]);

  const merged = buildLyricUnits(
    [
      { timeMs: 0, text: 'Yeah' },
      { timeMs: 1000, text: 'Yeah' },
      { timeMs: 2000, text: 'Other' },
    ],
    4000,
    INSTRUMENTAL,
  );
  assert.deepEqual(merged, [
    { startMs: 0, endMs: 2000, text: 'Yeah' },
    { startMs: 2000, endMs: 4000, text: 'Other' },
  ]);

  assert.equal(findLyricUnitIndex(units, 0), 0);
  assert.equal(findLyricUnitIndex(units, 1999), 0);
  assert.equal(findLyricUnitIndex(units, 2000), 1);
  assert.equal(findLyricUnitIndex(units, 9999), 2);
  assert.equal(findLyricUnitIndex(units, 10_000), 3);
  assert.equal(findLyricUnitIndex(units, 500_000), 4);
});

test('joinLyricText separates lines like a sentence or a list', () => {
  assert.equal(joinLyricText('Hello', 'world'), 'Hello, world');
  assert.equal(joinLyricText('Hello world', 'again'), 'Hello world, again');
  assert.equal(joinLyricText('Hello.', 'world'), 'Hello. world');
  assert.equal(joinLyricText('Why?', 'Because'), 'Why? Because');
  assert.equal(joinLyricText('Wait…', 'okay'), 'Wait… okay');
  assert.equal(joinLyricText('One;', 'two'), 'One; two');
  assert.equal(joinLyricText('One:', 'two'), 'One: two');
  assert.equal(joinLyricText('One,', 'two'), 'One, two');
});

test('earliestSendAt finds the first free slot in the rolling window', () => {
  assert.equal(earliestSendAt([], EPOCH), EPOCH);
  assert.equal(earliestSendAt([EPOCH - 1000, EPOCH - 2000, EPOCH - 3000, EPOCH - 4000], EPOCH), EPOCH);

  const full = [EPOCH - 5000, EPOCH - 4000, EPOCH - 3000, EPOCH - 2000, EPOCH - 1000];
  assert.equal(earliestSendAt(full, EPOCH), EPOCH - 5000 + DEFAULT_WINDOW_MS);

  // Sends older than the window do not count, and future timestamps are ignored.
  assert.equal(earliestSendAt([...full.slice(1), EPOCH - 30_000], EPOCH), EPOCH);
  assert.equal(earliestSendAt([...full, EPOCH + 50_000], EPOCH), EPOCH - 5000 + DEFAULT_WINDOW_MS);

  // More than five sends (a past that broke the rule): wait for the sixth-newest to expire.
  const overflowing = [EPOCH - 9000, ...full];
  assert.equal(earliestSendAt(overflowing, EPOCH), EPOCH - 5000 + DEFAULT_WINDOW_MS);
});

test('slow lyrics stay line by line', () => {
  const units = buildLyricUnits(
    [0, 8, 16, 24, 32].map((seconds, index) => ({ timeMs: seconds * 1000, text: lineText(index) })),
    80_000,
    INSTRUMENTAL,
  );

  const first = planLyricBlock(units, 0, EPOCH, []);
  assert.deepEqual(first, {
    startIndex: 0,
    endIndex: 0,
    text: lineText(0),
    sendAtEpochMs: EPOCH,
    nextAtEpochMs: EPOCH + 8000,
  });

  const { blocks } = play(units);
  assert.equal(blocks.length, units.length, 'one update per line when the budget is nowhere near full');
  assert.ok(blocks.every((block) => block.startIndex === block.endIndex));
  assert.ok(blocks.every((block) => block.text === units[block.startIndex]?.text));
});

test('lines every three seconds stay single until the fifth send fills the window, then pack only what does not fit', () => {
  // Sends at 0, 3, 6, 9 and 15 are all allowed. At 15 the window is full until
  // 20.1s, so the line at 18 has to share the 15s update; 21s is free again.
  const times = [0, 3000, 6000, 9000, 15_000, 18_000, 21_000, 30_000];
  const units = buildLyricUnits(
    times.map((timeMs, index) => ({ timeMs, text: lineText(index) })),
    40_000,
    INSTRUMENTAL,
  );

  const { blocks } = play(units);
  assert.deepEqual(
    blocks.map((block) => [block.startIndex, block.endIndex]),
    [
      [0, 0],
      [1, 1],
      [2, 2],
      [3, 3],
      [4, 5],
      [6, 6],
      [7, 7],
    ],
  );
  assert.equal(blocks[4]?.text, `${lineText(4)}, ${lineText(5)}`);
});

test('a fast verse is packed so no update is ever left waiting for a slot', () => {
  for (const stepMs of [1000, 700, 2000]) {
    const units = unitsFromLrc(everyLine(stepMs), 60_000);
    const { blocks, sends } = play(units);

    assert.equal(sends.length, blocks.length);
    assert.ok(blocks.length < units.length, `${stepMs}ms lines should be grouped`);
    assert.ok(blocks.some((block) => block.endIndex > block.startIndex), 'at least one block holds several lines');

    let next = 0;
    for (const block of blocks) {
      assert.equal(block.startIndex, next, 'blocks partition the whole sheet');
      assert.equal(block.sendAt, EPOCH + (units[block.startIndex]?.startMs ?? 0));
      assert.ok(Array.from(block.text).length <= MAX_LYRIC_TEXT, `state too long: ${block.text.length}`);
      assert.equal(block.text, joinUnits(units, block.startIndex, block.endIndex));
      next = block.endIndex + 1;
    }
    assert.equal(next, units.length);

    for (let index = 0; index < sends.length; index++) {
      const sent = sends[index];
      if (sent === undefined) continue;
      const inWindow = sends.filter((other) => other <= sent && sent - other < DEFAULT_WINDOW_MS).length;
      assert.ok(inWindow <= DEFAULT_MAX_UPDATES, `window at send ${index} holds ${inWindow} updates`);
    }
  }
});

function joinUnits(units: readonly LyricUnit[], start: number, end: number): string {
  let text = '';
  for (let index = start; index <= end; index++) {
    const unit = units[index];
    if (!unit) continue;
    text = text.length === 0 ? unit.text : joinLyricText(text, unit.text);
  }
  return text;
}

test('fast lines respect the 68-character grouped state limit, counting code points', () => {
  // Two 30-character lines join to 62 code points and fit both card lines.
  // Three would be 92, so no block may hold more than two.
  const ascii = buildLyricUnits(
    Array.from({ length: 10 }, (_, index) => ({ timeMs: index * 2000, text: `${index}`.padEnd(30, 'a') })),
    22_000,
    INSTRUMENTAL,
  );
  const { blocks: asciiBlocks } = play(ascii);
  assert.ok(
    asciiBlocks.some((block) => block.endIndex - block.startIndex === 1),
    'two 30-character lines are grouped when the update budget needs it',
  );
  for (const block of asciiBlocks) {
    assert.ok(Array.from(block.text).length <= MAX_LYRIC_TEXT);
    assert.ok(block.endIndex - block.startIndex <= 1, 'three 30-character lines exceed 68 code points');
  }

  // Each emoji line is 30 code points but 59 UTF-16 units. Two of them are
  // 62 code points and fit; a UTF-16 length check against 68 would reject them.
  const emojiLines = Array.from({ length: 10 }, (_, index) => ({
    timeMs: index * 2000,
    text: `${'😀'.repeat(29)}${String.fromCharCode(65 + index)}`,
  }));
  const emoji = buildLyricUnits(emojiLines, 22_000, INSTRUMENTAL);
  const { blocks: emojiBlocks } = play(emoji);
  assert.ok(
    emojiBlocks.some((block) => block.endIndex - block.startIndex === 1),
    'two 30-code-point emoji lines fit in one update',
  );
  assert.ok(
    emojiBlocks.every((block) => block.endIndex - block.startIndex <= 1),
    'three emoji lines exceed 68 code points',
  );
  for (const block of emojiBlocks) assert.ok(Array.from(block.text).length <= MAX_LYRIC_TEXT);

  // 60-character lines are still shown whole, but two of them (122 code points)
  // can no longer share one update the way they could at 128.
  const sixty = buildLyricUnits(
    Array.from({ length: 10 }, (_, index) => ({ timeMs: index * 2000, text: `${index}`.padEnd(60, 'b') })),
    22_000,
    INSTRUMENTAL,
  );
  const single = planLyricBlock(sixty, 0, EPOCH, []);
  assert.ok(single);
  assert.equal(single.endIndex, 0, 'two 60-character lines do not fit the 68-character limit');
  assert.equal(Array.from(single.text).length, 60);
});

test('a single overlong line is still shown, truncated to 68 characters', () => {
  const units = buildLyricUnits([{ timeMs: 0, text: 'L'.repeat(300) }], 5000, INSTRUMENTAL);
  const choice = planLyricBlock(units, 0, EPOCH, []);
  assert.ok(choice);
  assert.equal(choice.startIndex, 0);
  assert.equal(choice.endIndex, 0);
  assert.equal(Array.from(choice.text).length, MAX_LYRIC_TEXT);
  assert.ok(choice.text.endsWith('…'));
});

test('a full window shifts the plan to where playback will be when the slot opens', () => {
  const units = unitsFromLrc(everyLine(1000), 60_000);
  const full = [EPOCH - 5000, EPOCH - 4000, EPOCH - 3000, EPOCH - 2000, EPOCH - 1000];
  const slot = EPOCH - 5000 + DEFAULT_WINDOW_MS; // 15.1s from now

  const playing = planLyricBlock(units, 0, EPOCH, full);
  assert.ok(playing);
  assert.equal(playing.sendAtEpochMs, slot);
  assert.equal(playing.startIndex, 15, 'the line at 15.1s starts the first possible block');
  assert.ok(playing.endIndex >= 16, 'the block covers lines until the next slot opens');
  assert.equal(playing.text, joinUnits(units, playing.startIndex, playing.endIndex));
  assert.equal(playing.nextAtEpochMs, EPOCH + (units[playing.endIndex + 1]?.startMs ?? 0));

  const paused = planLyricBlock(units, 0, EPOCH, full, {}, false);
  assert.ok(paused);
  assert.equal(paused.sendAtEpochMs, slot);
  assert.equal(paused.startIndex, 0, 'a paused position does not advance while waiting');
  assert.ok(paused.text.startsWith(units[0]?.text ?? ''));

  // Mid-line, the plan starts at the line active when the slot opens.
  const midLine = planLyricBlock(units, 500, EPOCH, full);
  assert.ok(midLine);
  assert.equal(midLine.startIndex, 15);
});

test('the grouper keeps a block until it has played out, then plans the next one', () => {
  const sources = parseLrc(everyLine(1000));
  const units = buildLyricUnits(sources, 60_000, INSTRUMENTAL);
  const grouper = new LyricGrouper();
  const firstChoice = planLyricBlock(units, 0, EPOCH, []);
  assert.ok(firstChoice);
  assert.ok(firstChoice.endIndex > firstChoice.startIndex, 'this sheet needs a grouped first block');

  const first = grouper.textFor(sources, 0, 60_000, INSTRUMENTAL, EPOCH, []);
  assert.equal(first, firstChoice.text);

  // Inside the block, later ticks return the same text even though a fresh
  // plan from a later line might differ.
  for (let index = 1; index <= firstChoice.endIndex; index++) {
    const text = grouper.textFor(sources, index * 1000, 60_000, INSTRUMENTAL, EPOCH + index * 1000, [EPOCH]);
    assert.equal(text, first, `tick inside the block at line ${index} must not change the status`);
  }

  // At the line after the block, the next block is planned.
  const nextIndex = firstChoice.endIndex + 1;
  const nextText = grouper.textFor(
    sources,
    nextIndex * 1000,
    60_000,
    INSTRUMENTAL,
    EPOCH + nextIndex * 1000,
    [EPOCH],
  );
  assert.notEqual(nextText, first);
  assert.ok(nextText.startsWith(units[nextIndex]?.text ?? ''), 'the new block starts with the current line');

  // A new lyric sheet or a settings change rebuilds the units.
  const changed = grouper.textFor(sources, nextIndex * 1000, 60_000, 'la la', EPOCH + nextIndex * 1000, [EPOCH]);
  assert.equal(changed, nextText, 'lyrics on screen do not depend on the instrumental text');

  grouper.reset();
  const afterReset = grouper.textFor(sources, nextIndex * 1000, 60_000, INSTRUMENTAL, EPOCH + nextIndex * 1000, [
    EPOCH,
  ]);
  assert.equal(afterReset, nextText);
});

test('a seek outside the current block plans a new one', () => {
  const lines = Array.from({ length: 48 }, (_, index) => ({ timeMs: index * 1000, text: lineText(index) }));
  const units = buildLyricUnits(lines, 48_000, INSTRUMENTAL);
  const grouper = new LyricGrouper();
  const firstChoice = planLyricBlock(units, 0, EPOCH, []);
  assert.ok(firstChoice);
  assert.ok(firstChoice.endIndex > 0 && firstChoice.endIndex < 20);

  const first = grouper.textFor(lines, 0, 48_000, INSTRUMENTAL, EPOCH, []);
  assert.equal(first, firstChoice.text);

  // Seeking to another line of the same block keeps the same status.
  assert.equal(
    grouper.textFor(lines, 1000, 48_000, INSTRUMENTAL, EPOCH + 2000, [EPOCH]),
    first,
    'a seek inside the block does not resend it',
  );

  // Seeking past the block plans a fresh one at the new line.
  const jumpIndex = firstChoice.endIndex + 5;
  const jumpHistory = [EPOCH + 30_000, EPOCH + 34_000, EPOCH + 36_000, EPOCH + 38_000];
  const jumped = grouper.textFor(
    lines,
    jumpIndex * 1000,
    48_000,
    INSTRUMENTAL,
    EPOCH + 40_000,
    jumpHistory,
  );
  assert.notEqual(jumped, first);
  assert.ok(jumped.startsWith(units[jumpIndex]?.text ?? ''), 'a forward seek starts a fresh block at the new line');
  assert.equal(
    grouper.textFor(lines, (jumpIndex + 1) * 1000, 48_000, INSTRUMENTAL, EPOCH + 41_000, jumpHistory),
    jumped,
    'the new block stays until it has played out',
  );

  // Going back before where the cached block was created also re-plans.
  const back = grouper.textFor(lines, 0, 48_000, INSTRUMENTAL, EPOCH + 42_000, jumpHistory);
  assert.ok(back.startsWith(units[0]?.text ?? ''), 'seeking backwards starts from the line now playing');
  assert.equal(
    grouper.textFor(lines, 1000, 48_000, INSTRUMENTAL, EPOCH + 43_000, jumpHistory),
    back,
    'the block planned after the seek stays put',
  );

  // A different lyric sheet gets its own units even at the same position.
  const otherLines = [{ timeMs: 0, text: 'Other sheet' }];
  assert.equal(grouper.textFor(otherLines, 0, 48_000, INSTRUMENTAL, EPOCH + 43_000, jumpHistory), 'Other sheet');
});

test('a changed instrumental text rebuilds the units and clears the cached block', () => {
  const lines = [{ timeMs: 2000, text: 'First line' }, { timeMs: 3000, text: 'Second line' }];
  const grouper = new LyricGrouper();
  const before = grouper.textFor(lines, 0, 5000, '♪ ♪', EPOCH, []);
  assert.equal(before, '♪ ♪');

  const after = grouper.textFor(lines, 0, 5000, 'la la', EPOCH, []);
  assert.equal(after, 'la la');
});

test('instrumental breaks and intros are ordinary units and long gaps reset the budget', () => {
  const source = [
    '[00:08.00]After the intro',
    '[00:09.00]Second',
    '[00:10.00]Third',
    '[00:11.00]',
    '[00:14.00]After the break',
    '[00:30.00]Much later',
    '[00:31.00]Next',
  ].join('\n');
  const units = unitsFromLrc(source, 60_000);
  const { blocks } = play(units);

  assert.equal(blocks[0]?.text, '♪ ♪', 'a quiet intro is shown alone');
  assert.equal(blocks[0]?.endIndex, 0);
  assert.ok(
    blocks.every((block) => block.text.length > 0),
    'every block has text',
  );
  // After the 16-second gap from 14s to 30s the budget is empty again, so the
  // last lines are shown one at a time.
  const lastTwo = blocks.slice(-2);
  assert.deepEqual(
    lastTwo.map((block) => [block.startIndex, block.endIndex]),
    [
      [units.length - 2, units.length - 2],
      [units.length - 1, units.length - 1],
    ],
  );
});
