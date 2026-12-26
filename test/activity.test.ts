import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ARTWORK_DEFER_MIN_SENDS,
  CARD_LINE_TEXT,
  MAX_BUTTON_LABEL,
  MAX_LYRIC_TEXT,
  MAX_TEXT,
  buildActivity,
  buildTestActivity,
  isArtworkOnlyChange,
  previewActivity,
  shouldDeferArtworkChange,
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
const LABEL = 'Neon Skyline — The Example';
const LONG_LYRIC = 'Hello world this is a longer lyric line';
const MAX_LINE_LYRIC = 'Hello world this is a short lyric!'; // exactly 34 code points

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

test('buildActivity defaults to the lyric-first card while playing', () => {
  const result = buildActivity(input({ line: '  Hello   world  ' }));

  assert.equal(result.payload.type, 2);
  assert.equal(result.payload.status_display_type, 2);
  assert.equal(result.payload.details, 'Hello world');
  assert.equal(result.payload.state, LABEL);
  assert.deepEqual(result.payload.assets, {
    large_image: 'https://img.test/cover.jpg',
    large_text: 'Midnight Drive',
    large_url: track.url,
  });
  assert.equal(result.payload.details_url, track.url);
  assert.equal(result.payload.state_url, track.url);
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
  assert.equal('state_url' in plain.payload, false);
  assert.equal(plain.payload.assets?.large_url, undefined);
  assert.equal(plain.payload.assets?.large_image, track.artworkUrl);

  const insecure = buildActivity(
    input({ track: { ...track, url: 'http://insecure.test/track', artworkUrl: '' } }),
  );
  assert.equal('buttons' in insecure.payload, false);
  assert.equal('details_url' in insecure.payload, false);
  assert.equal('state_url' in insecure.payload, false);
  assert.equal('assets' in insecure.payload, false);
});

test('buildActivity falls back to the album, artist or a default for art hover text', () => {
  const noAlbum = buildActivity(input({ track: { ...track, album: '  ' } }));
  assert.equal(noAlbum.payload.assets?.large_text, 'The Example');

  const nothing = buildActivity(input({ statusDisplay: 'song', track: { ...track, title: '  ', artist: '', album: '' } }));
  assert.equal(nothing.payload.details, 'Unknown track — Unknown artist');
  assert.equal(nothing.payload.state, 'Hello world');

  const lyricNothing = buildActivity(input({ track: { ...track, title: '  ', artist: '', album: '' } }));
  assert.equal(lyricNothing.payload.details, 'Hello world');
  assert.equal(lyricNothing.payload.state, 'Unknown track — Unknown artist');
});

test('buildActivity pads short text to Discord\'s two-character minimum', () => {
  const empty = buildActivity(input({ line: '', instrumentalText: '  ♪  ' }));
  assert.equal(empty.payload.details, '♪ ', 'padded to the two-character Discord minimum');
  assert.equal(empty.payload.state, LABEL);

  const tiny = buildActivity(input({ line: 'a' }));
  assert.equal(tiny.payload.details, 'a ');
  assert.equal(tiny.payload.details.length, 2, 'Discord requires at least two characters');

  const oneTiny = buildActivity(input({ line: '', instrumentalText: 'x' }));
  assert.equal(oneTiny.payload.details, 'x ');

  const nothing = buildActivity(input({ line: '   ', instrumentalText: '   ' }));
  assert.equal(nothing.payload.details, '♪ ♪');

  const songEmpty = buildActivity(input({ statusDisplay: 'song', line: '', instrumentalText: '  ♪  ' }));
  assert.equal(songEmpty.payload.details, LABEL);
  assert.equal(songEmpty.payload.state, '♪ ');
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

test('song mode keeps the song and artist on top and clips the lyric to one card line', () => {
  const short = buildActivity(input({ statusDisplay: 'song', line: 'Hello world' }));
  assert.equal(short.payload.details, LABEL);
  assert.equal(short.payload.state, 'Hello world');
  assert.equal(short.payload.assets?.large_text, 'Midnight Drive');

  const longLine = "I've been on my own for long enough";
  const long = buildActivity(input({ statusDisplay: 'song', line: longLine }));
  assert.equal(long.payload.details, LABEL, 'the top line never swaps with the lyric');
  assert.equal(long.payload.state, truncate(longLine, CARD_LINE_TEXT));
  assert.equal(Array.from(long.payload.state).length, CARD_LINE_TEXT);
  assert.ok(long.payload.state.endsWith('…'));
  assert.equal(long.payload.assets?.large_text, 'Midnight Drive', 'the lyric is clipped, not moved to the hover');

  const exact = buildActivity(input({ statusDisplay: 'song', line: 'a'.repeat(CARD_LINE_TEXT) }));
  assert.equal(exact.payload.state, 'a'.repeat(CARD_LINE_TEXT), 'a lyric that exactly fits is not clipped');
});

test('lyric mode leads with a short lyric and puts the song below', () => {
  const short = buildActivity(input({ line: 'Hello world' }));
  assert.equal(short.payload.details, 'Hello world');
  assert.equal(short.payload.state, LABEL);
  assert.equal(short.payload.assets?.large_text, 'Midnight Drive');

  const exact = buildActivity(input({ line: MAX_LINE_LYRIC }));
  assert.equal(exact.payload.details, MAX_LINE_LYRIC);
  assert.equal(Array.from(exact.payload.details).length, CARD_LINE_TEXT);
  assert.equal(exact.payload.state, LABEL);
  assert.equal(exact.payload.assets?.large_text, 'Midnight Drive', '34 code points still fit one card line');

  const app = buildActivity(input({ statusDisplay: 'app', line: MAX_LINE_LYRIC }));
  assert.equal(app.payload.details, exact.payload.details, 'app mode shares the lyric-first card');
  assert.equal(app.payload.state, exact.payload.state);
  assert.equal(app.payload.status_display_type, 0);
});

test('buildActivity uses both card lines for a long lyric and moves the song to the cover hover', () => {
  const result = buildActivity(input({ line: LONG_LYRIC }));

  assert.equal(result.payload.details, 'Hello world this is');
  assert.equal(result.payload.state, 'a longer lyric line');
  assert.deepEqual(result.payload.assets, {
    large_image: 'https://img.test/cover.jpg',
    large_text: LABEL,
    large_url: track.url,
  });
  assert.equal(result.payload.details_url, track.url);
  assert.equal(result.payload.state_url, track.url, 'both card lines stay clickable');
  assert.deepEqual(result.payload.buttons, [{ label: 'Listen on Spotify', url: track.url }]);

  const app = buildActivity(input({ statusDisplay: 'app', line: LONG_LYRIC }));
  assert.equal(app.payload.details, result.payload.details);
  assert.equal(app.payload.state, result.payload.state);
  assert.equal(app.payload.status_display_type, 0);
  assert.equal(app.payload.assets?.large_text, LABEL);
});

test('buildActivity splits very long and emoji lyrics without exceeding either card line', () => {
  const long = buildActivity(input({ line: 'L'.repeat(300) }));
  assert.equal(Array.from(long.payload.details).length, CARD_LINE_TEXT);
  assert.equal(Array.from(long.payload.state).length, CARD_LINE_TEXT);
  assert.ok(long.payload.state.endsWith('…'));
  assert.equal(long.payload.assets?.large_text, LABEL);
  assert.equal(long.payload.details_url, track.url);
  assert.equal(long.payload.state_url, track.url);

  const emoji = buildActivity(input({ line: '😀'.repeat(40) }));
  assert.equal(Array.from(emoji.payload.details ?? '').length, 20);
  assert.equal(Array.from(emoji.payload.state).length, 20);
  assert.equal(emoji.payload.details?.length, 40, 'no broken surrogate pairs');
  assert.equal(emoji.payload.state.length, 40, 'no broken surrogate pairs');
  assert.equal(emoji.payload.assets?.large_text, LABEL);
});

test('buildActivity truncates long titles and keeps the album hover when the lyric fits one line', () => {
  const longTrack = { ...track, title: 'T'.repeat(100), artist: 'A'.repeat(100) };

  const lyricFirst = buildActivity(input({ track: longTrack, line: 'Short lyric' }));
  assert.equal(lyricFirst.payload.details, 'Short lyric');
  assert.equal(Array.from(lyricFirst.payload.state).length, MAX_TEXT);
  assert.ok(lyricFirst.payload.state.endsWith('…'));
  assert.equal(lyricFirst.payload.assets?.large_text, 'Midnight Drive');

  const songFirst = buildActivity(input({ track: longTrack, line: 'Short lyric', statusDisplay: 'song' }));
  assert.equal(Array.from(songFirst.payload.details).length, MAX_TEXT);
  assert.ok(songFirst.payload.details.endsWith('…'));
  assert.equal(songFirst.payload.state, 'Short lyric');
  assert.equal(songFirst.payload.assets?.large_text, 'Midnight Drive');

  const twoLines = buildActivity(input({ track: longTrack, line: LONG_LYRIC }));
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

  const noLinks = buildActivity(input({ links: false }));
  assert.notEqual(base.signature, noLinks.signature);

  const app = buildActivity(input({ statusDisplay: 'app' }));
  assert.notEqual(base.signature, app.signature, 'the member-list choice is part of what is shown');

  const song = buildActivity(input({ statusDisplay: 'song' }));
  assert.notEqual(base.signature, song.signature, 'a different card layout is a different activity');
});

test('buildActivity maps the three display choices to the right layouts and status_display_type', () => {
  const lyric = buildActivity(input({ statusDisplay: 'lyric' }));
  const app = buildActivity(input({ statusDisplay: 'app' }));
  const song = buildActivity(input({ statusDisplay: 'song' }));
  const fallback = buildActivity(input());

  assert.equal(fallback.payload.status_display_type, 2, 'lyric is the default');
  assert.equal(lyric.payload.status_display_type, 2, 'lyric leads with details');
  assert.equal(song.payload.status_display_type, 2, 'song leads with details');
  assert.equal(app.payload.status_display_type, 0, 'app name is selected by type 0');

  assert.equal(app.payload.details, lyric.payload.details);
  assert.equal(app.payload.state, lyric.payload.state);
  assert.equal(app.payload.assets?.large_text, lyric.payload.assets?.large_text);
  assert.notEqual(app.signature, lyric.signature, 'app and lyric differ in the member list');

  assert.equal(song.payload.details, LABEL);
  assert.equal(song.payload.state, 'Hello world');
  assert.notEqual(song.signature, lyric.signature);
});

test('previewActivity describes the member-list line, card lines and extras', () => {
  const lyric = previewActivity(buildActivity(input({ line: 'Hello world' })), 'lyric');
  assert.deepEqual(lyric, {
    statusDisplay: 'lyric',
    statusLine: 'Hello world',
    details: 'Hello world',
    state: LABEL,
    artworkUrl: track.artworkUrl,
    progress: true,
    button: true,
    example: false,
  });

  const song = previewActivity(buildActivity(input({ line: 'Hello world', statusDisplay: 'song' })), 'song');
  assert.equal(song.statusLine, LABEL);
  assert.equal(song.details, LABEL);
  assert.equal(song.state, 'Hello world');

  const long = previewActivity(buildActivity(input({ line: LONG_LYRIC })), 'lyric');
  assert.equal(long.statusLine, 'Hello world this is', 'the member list only fits the top line');
  assert.equal(long.details, 'Hello world this is');
  assert.equal(long.state, 'a longer lyric line');

  const app = previewActivity(buildActivity(input({ statusDisplay: 'app', line: 'Hello world' })), 'app', {
    example: true,
  });
  assert.equal(app.statusLine, 'Lilt', 'the app choice shows the Discord application name');
  assert.equal(app.details, 'Hello world');
  assert.equal(app.example, true);

  const plain = previewActivity(
    buildActivity(
      input({
        isPlaying: false,
        listenButton: false,
        links: false,
        track: { ...track, artworkUrl: '' },
      }),
    ),
    'lyric',
  );
  assert.equal(plain.artworkUrl, null);
  assert.equal(plain.progress, false);
  assert.equal(plain.button, false);
});

test('isArtworkOnlyChange spots cosmetic art updates and ignores everything else', () => {
  const noArt = buildActivity(input({ track: { ...track, artworkUrl: '' } }));
  const withArt = buildActivity(input());
  assert.equal(isArtworkOnlyChange(noArt, withArt), true, 'art arriving is cosmetic');
  assert.equal(isArtworkOnlyChange(withArt, noArt), true, 'art being dropped is cosmetic');
  assert.equal(isArtworkOnlyChange(withArt, withArt), false, 'an unchanged activity is not a deferred edit');

  const otherArt = buildActivity(input({ track: { ...track, artworkUrl: 'https://img.test/other.jpg' } }));
  assert.equal(isArtworkOnlyChange(withArt, otherArt), true, 'a different cover URL or hover text is cosmetic');

  const otherLine = buildActivity(input({ line: 'Another line' }));
  assert.equal(isArtworkOnlyChange(withArt, otherLine), false, 'a lyric change is essential');

  const hiddenButton = buildActivity(input({ listenButton: false }));
  assert.equal(isArtworkOnlyChange(withArt, hiddenButton), false, 'a settings change is essential');

  const appMode = buildActivity(input({ statusDisplay: 'app' }));
  assert.equal(isArtworkOnlyChange(withArt, appMode), false, 'the member-list choice is essential');

  const seeked = buildActivity(input({ positionMs: 31_000 }));
  assert.equal(isArtworkOnlyChange(withArt, seeked), false, 'a progress jump is essential');

  assert.equal(isArtworkOnlyChange(null, withArt), false);
  assert.equal(isArtworkOnlyChange(withArt, null), false);
});

test('shouldDeferArtworkChange waits until two sends are already in the window', () => {
  const noArt = buildActivity(input({ track: { ...track, artworkUrl: '' } }));
  const withArt = buildActivity(input());
  const otherLine = buildActivity(input({ line: 'Another line' }));

  assert.equal(ARTWORK_DEFER_MIN_SENDS, 2);
  assert.equal(shouldDeferArtworkChange(noArt, withArt, 0), false);
  assert.equal(shouldDeferArtworkChange(noArt, withArt, 1), false);
  assert.equal(shouldDeferArtworkChange(noArt, withArt, 2), true);
  assert.equal(shouldDeferArtworkChange(noArt, withArt, 5), true);
  assert.equal(shouldDeferArtworkChange(noArt, otherLine, 5), false, 'only cosmetic changes wait');
});

test('buildTestActivity produces a friendly listening activity with the chosen mapping', () => {
  const result = buildTestActivity();
  assert.equal(result.payload.type, 2);
  assert.equal(result.payload.status_display_type, 2);
  assert.equal(result.startEpochMs, null);
  assert.match(result.payload.details, /Lilt/);
  assert.ok(Array.from(result.payload.state).length >= 2);
  assert.equal(typeof result.signature, 'string');

  assert.equal(buildTestActivity('song').payload.status_display_type, 2);
  assert.equal(buildTestActivity('lyric').payload.status_display_type, 2);
  assert.equal(buildTestActivity('app').payload.status_display_type, 0);
  assert.equal(buildTestActivity('lyric').signature, result.signature, 'lyric is the default test status');
  assert.notEqual(buildTestActivity('app').signature, result.signature);
});
