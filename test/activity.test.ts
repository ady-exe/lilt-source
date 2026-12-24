import assert from 'node:assert/strict';
import test from 'node:test';
import { MAX_BUTTON_LABEL, MAX_TEXT, buildActivity, buildTestActivity, truncate } from '../src/presence/activity.ts';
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

test('buildActivity truncates long titles and lyrics to 128 characters', () => {
  const result = buildActivity(
    input({
      track: { ...track, title: 'T'.repeat(100), artist: 'A'.repeat(100) },
      line: 'L'.repeat(300),
    }),
  );
  assert.equal(Array.from(result.payload.details).length, MAX_TEXT);
  assert.ok(result.payload.details.endsWith('…'));
  assert.equal(Array.from(result.payload.state).length, MAX_TEXT);
  assert.ok(result.payload.state.endsWith('…'));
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

test('buildTestActivity produces a friendly listening activity', () => {
  const result = buildTestActivity();
  assert.equal(result.payload.type, 2);
  assert.equal(result.payload.status_display_type, 2);
  assert.equal(result.startEpochMs, null);
  assert.match(result.payload.details, /Lilt/);
  assert.ok(Array.from(result.payload.state).length >= 2);
  assert.equal(typeof result.signature, 'string');
});
