import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CARD_LINE_TEXT,
  MAX_BUTTON_LABEL,
  MAX_LYRIC_TEXT,
  MAX_TEXT,
  buildActivity,
  buildTestActivity,
  splitCardLines,
  truncate,
} from '../src/presence/activity.ts';
import type { Track } from '../src/types.ts';

const track: Track = {
  id: 'abc',
  kind: 'track',
  title: 'Neon Skyline',
  artist: 'The Example',
  album: 'Midnight Drive',
  artworkUrl: 'https://img.test/cover.jpg',
  url: 'https://open.spotify.com/track/abc',
  durationMs: 210_000,
  isLocal: false,
};

function input(overrides: Partial<Parameters<typeof buildActivity>[0]> = {}): Parameters<typeof buildActivity>[0] {
  return {
    track,
    isPlaying: true,
    positionMs: 30_000,
    nowEpochMs: 1_700_000_000_000,
    line: 'Hello world',
    listenButton: true,
    links: true,
    instrumentalText: '♪ ♪',
    ...overrides,
  };
}

test('buildActivity fills every Discord field while playing', () => {
  const result = buildActivity(input({ line: '  Hello   world  ' }));

  assert.equal(result.payload.type, 2);
  assert.equal(result.payload.status_display_type, 2);
  assert.equal(result.payload.details, 'Neon Skyline — The Example');
  assert.equal(result.payload.state, 'Hello world');
  assert.deepEqual(result.payload.assets, {
    large_image: 'https://img.test/cover.jpg',
    large_text: 'Midnight Drive',
    large_url: track.url,
  });
  assert.equal(result.payload.details_url, track.url);
  assert.deepEqual(result.payload.buttons, [{ label: 'Listen on Spotify', url: track.url }]);

  const start = 1_700_000_000_000 - 30_000;
  assert.equal(result.startEpochMs, start);
  assert.deepEqual(result.payload.timestamps, { start, end: start + 210_000 });
});

test('buildActivity leaves out timestamps while paused or when the length is unknown', () => {
  const paused = buildActivity(input({ isPlaying: false }));
  assert.equal(paused.startEpochMs, null);
  assert.equal('timestamps' in paused.payload, false);

  const unknownLength = buildActivity(input({ track: { ...track, durationMs: 0 } }));
  assert.equal(unknownLength.startEpochMs, null);
  assert.equal('timestamps' in unknownLength.payload, false);
});

test('buildActivity respects the button and link preferences', () => {
  const plain = buildActivity(input({ listenButton: false, links: false }));
  assert.equal('buttons' in plain.payload, false);
  assert.equal('details_url' in plain.payload, false);
  assert.equal(plain.payload.assets?.large_url, undefined);
  assert.equal(plain.payload.assets?.large_image, track.artworkUrl);

  const insecure = buildActivity(
    input({ track: { ...track, url: 'http://insecure.test/track', artworkUrl: '' } }),
  );
  assert.equal('buttons' in insecure.payload, false);
  assert.equal('details_url' in insecure.payload, false);
  assert.equal('assets' in insecure.payload, false);
});

test('buildActivity falls back to the album, artist or a default for art hover text', () => {
  const noAlbum = buildActivity(input({ track: { ...track, album: '  ' } }));
  assert.equal(noAlbum.payload.assets?.large_text, 'The Example');

  const nothing = buildActivity(input({ track: { ...track, title: '  ', artist: '', album: '' } }));
  assert.equal(nothing.payload.details, 'Unknown track — Unknown artist');
});

test('buildActivity puts the instrumental text on screen when there is no lyric', () => {
  const empty = buildActivity(input({ line: '', instrumentalText: '  ♪  ' }));
  assert.equal(empty.payload.state, '♪ ', 'padded to the two-character Discord minimum');

  const tiny = buildActivity(input({ line: 'a' }));
  assert.equal(tiny.payload.state, 'a ');
  assert.equal(tiny.payload.state.length, 2, 'Discord requires at least two characters');

  const oneTiny = buildActivity(input({ line: '', instrumentalText: 'x' }));
  assert.equal(oneTiny.payload.state, 'x ');

  const nothing = buildActivity(input({ line: '   ', instrumentalText: '   ' }));
  assert.equal(nothing.payload.state, '♪ ♪');
});

test('truncate cuts long text to the Discord limit without splitting emoji', () => {
  assert.equal(truncate('short'), 'short');
  assert.equal(truncate('a'.repeat(MAX_TEXT)), 'a'.repeat(MAX_TEXT));

  const long = truncate('a'.repeat(500));
  assert.equal(Array.from(long).length, MAX_TEXT);
  assert.ok(long.endsWith('…'));

  const emoji = truncate('😀'.repeat(300));
  assert.equal(Array.from(emoji).length, MAX_TEXT);
  assert.equal(emoji.length, (MAX_TEXT - 1) * 2 + 1, 'no broken surrogate pairs');
  assert.equal(truncate('a'.repeat(10), MAX_BUTTON_LABEL), 'a'.repeat(10));
});

test('splitCardLines leaves text that fits one card line alone', () => {
  assert.equal(CARD_LINE_TEXT, 34);
  assert.equal(MAX_LYRIC_TEXT, 68);
  assert.equal(splitCardLines('Hello world'), null);
  assert.equal(splitCardLines('a'.repeat(CARD_LINE_TEXT)), null);
  assert.equal(splitCardLines('  a'.repeat(10)), null, 'whitespace is tidied before measuring');
});

test('splitCardLines prefers a balanced word break and fits each half', () => {
  const line = 'Hello world this is a longer lyric line';
  assert.equal(Array.from(line).length, 39);
  assert.deepEqual(splitCardLines(line), ['Hello world this is', 'a longer lyric line']);

  const awkward = 'Supercalifragilisticexpialidociousandthensome';
  const halves = splitCardLines(awkward);
  assert.ok(halves, 'text with no spaces still splits');
  assert.equal(halves[0] + halves[1], awkward, 'a hard split keeps every character');
  assert.ok(Array.from(halves[0]).length <= CARD_LINE_TEXT);
  assert.ok(Array.from(halves[1]).length <= CARD_LINE_TEXT);

  // A word break after punctuation can win over a slightly more even break.
  const punctuated = `${'abcdefghijklmnopq'}, x abcdefghijklmnopqrs`;
  assert.equal(Array.from(punctuated).length, 40);
  assert.deepEqual(splitCardLines(punctuated), ['abcdefghijklmnopq,', 'x abcdefghijklmnopqrs']);

  // An even split on either side of the middle puts the longer piece on top.
  assert.deepEqual(splitCardLines("I've been on my own for long enough"), ["I've been on my own", 'for long enough']);
});

test('splitCardLines caps text at 68 code points and keeps emoji whole', () => {
  const exact = 'a'.repeat(MAX_LYRIC_TEXT);
  assert.deepEqual(splitCardLines(exact), ['a'.repeat(CARD_LINE_TEXT), 'a'.repeat(CARD_LINE_TEXT)]);

  const slightlyLong = 'b'.repeat(MAX_LYRIC_TEXT + 1);
  const cut = splitCardLines(slightlyLong);
  assert.ok(cut);
  assert.equal(cut[0] + cut[1], `${'b'.repeat(MAX_LYRIC_TEXT - 1)}…`);
  assert.equal(Array.from(cut[0]).length, CARD_LINE_TEXT);
  assert.equal(Array.from(cut[1]).length, CARD_LINE_TEXT);

  const words = 'One, two, three, four, five, six, seven';
  const wordHalves = splitCardLines(words);
  assert.ok(wordHalves);
  assert.equal(`${wordHalves[0]} ${wordHalves[1]}`, words, 'a word break keeps all the words');

  const emoji = '😀'.repeat(40);
  const emojiHalves = splitCardLines(emoji);
  assert.ok(emojiHalves);
  assert.equal(Array.from(emojiHalves[0]).length, 20);
  assert.equal(Array.from(emojiHalves[1]).length, 20);
  assert.equal(emojiHalves[0].length, 40, 'no broken surrogate pairs');
  assert.equal(emojiHalves[1].length, 40, 'no broken surrogate pairs');
});

test('buildActivity uses both card lines for a long lyric and moves the song to the cover hover', () => {
  const line = 'Hello world this is a longer lyric line';
  const result = buildActivity(input({ line }));

  assert.equal(result.payload.details, 'Hello world this is');
  assert.equal(result.payload.state, 'a longer lyric line');
  assert.deepEqual(result.payload.assets, {
    large_image: 'https://img.test/cover.jpg',
    large_text: 'Neon Skyline — The Example',
    large_url: track.url,
  });
  assert.equal(result.payload.details_url, track.url);
  assert.deepEqual(result.payload.buttons, [{ label: 'Listen on Spotify', url: track.url }]);

  const exact = buildActivity(input({ line: 'a'.repeat(CARD_LINE_TEXT) }));
  assert.equal(exact.payload.details, 'Neon Skyline — The Example', 'one full card line stays in the normal layout');
  assert.equal(exact.payload.state, 'a'.repeat(CARD_LINE_TEXT));
  assert.equal(exact.payload.assets?.large_text, 'Midnight Drive');
});

test('buildActivity splits very long and emoji lyrics without exceeding either card line', () => {
  const long = buildActivity(input({ line: 'L'.repeat(300) }));
  assert.equal(Array.from(long.payload.details).length, CARD_LINE_TEXT);
  assert.equal(Array.from(long.payload.state).length, CARD_LINE_TEXT);
  assert.ok(long.payload.state.endsWith('…'));
  assert.equal(long.payload.assets?.large_text, 'Neon Skyline — The Example');

  const emoji = buildActivity(input({ line: '😀'.repeat(40) }));
  assert.equal(Array.from(emoji.payload.details ?? '').length, 20);
  assert.equal(Array.from(emoji.payload.state).length, 20);
  assert.equal(emoji.payload.details?.length, 40, 'no broken surrogate pairs');
  assert.equal(emoji.payload.state.length, 40, 'no broken surrogate pairs');
  assert.equal(emoji.payload.assets?.large_text, 'Neon Skyline — The Example');
});

test('buildActivity truncates long titles and keeps the album hover when the lyric fits one line', () => {
  const result = buildActivity(
    input({
      track: { ...track, title: 'T'.repeat(100), artist: 'A'.repeat(100) },
      line: 'Short lyric',
    }),
  );
  assert.equal(Array.from(result.payload.details).length, MAX_TEXT);
  assert.ok(result.payload.details.endsWith('…'));
  assert.equal(result.payload.state, 'Short lyric');
  assert.equal(result.payload.assets?.large_text, 'Midnight Drive');

  const twoLines = buildActivity(
    input({
      track: { ...track, title: 'T'.repeat(100), artist: 'A'.repeat(100) },
      line: 'Hello world this is a longer lyric line',
    }),
  );
  assert.equal(Array.from(twoLines.payload.assets?.large_text ?? '').length, MAX_TEXT);
  assert.ok(twoLines.payload.assets?.large_text?.endsWith('…'));
});

test('the signature ignores timestamps but tracks what is shown', () => {
  const base = buildActivity(input());
  const later = buildActivity(input({ positionMs: 35_000, nowEpochMs: 1_700_000_005_000 }));
  assert.equal(base.signature, later.signature, 'a normal tick should not look like a change');

  const otherLine = buildActivity(input({ line: 'Another line' }));
  assert.notEqual(base.signature, otherLine.signature);

  const paused = buildActivity(input({ isPlaying: false }));
  assert.notEqual(base.signature, paused.signature);

  const noButton = buildActivity(input({ listenButton: false }));
  assert.notEqual(base.signature, noButton.signature);
});

test('buildActivity maps the Discord status display preference to status_display_type', () => {
  assert.equal(buildActivity(input({ statusDisplay: 'name' })).payload.status_display_type, 0);
  assert.equal(buildActivity(input({ statusDisplay: 'state' })).payload.status_display_type, 1);
  assert.equal(buildActivity(input({ statusDisplay: 'details' })).payload.status_display_type, 2);
  assert.equal(buildActivity(input()).payload.status_display_type, 2, 'details stays the default');

  const byName = buildActivity(input({ statusDisplay: 'name' }));
  const byState = buildActivity(input({ statusDisplay: 'state' }));
  const byDetails = buildActivity(input({ statusDisplay: 'details' }));
  assert.notEqual(byName.signature, byState.signature);
  assert.notEqual(byState.signature, byDetails.signature);
  assert.equal(byName.payload.details, byDetails.payload.details, 'only the member-list display type changes');
});

test('buildTestActivity produces a friendly listening activity', () => {
  const result = buildTestActivity();
  assert.equal(result.payload.type, 2);
  assert.equal(result.payload.status_display_type, 2);
  assert.equal(result.startEpochMs, null);
  assert.match(result.payload.details, /Lilt/);
  assert.ok(Array.from(result.payload.state).length >= 2);
  assert.equal(typeof result.signature, 'string');

  assert.equal(buildTestActivity('name').payload.status_display_type, 0);
  assert.equal(buildTestActivity('state').payload.status_display_type, 1);
  assert.equal(buildTestActivity('details').payload.status_display_type, 2);
});
