import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ARTWORK_DEFER_MIN_SENDS,
  GITHUB_BUTTON_LABEL,
  MAX_BUTTON_LABEL,
  MAX_TEXT,
  PUBLIC_PAGE_URL,
  buildActivity,
  buildTestActivity,
  isArtworkOnlyChange,
  previewActivity,
  shouldDeferArtworkChange,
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
    large_url: track.url,
  });
  assert.equal('large_text' in (result.payload.assets ?? {}), false, 'the cover has no album hover text');
  assert.equal(result.payload.details_url, track.url);
  assert.equal(result.payload.state_url, track.url);
  assert.deepEqual(result.payload.buttons, [
    { label: 'Listen on Spotify', url: track.url },
    { label: GITHUB_BUTTON_LABEL, url: PUBLIC_PAGE_URL },
  ]);
  assert.equal(PUBLIC_PAGE_URL, 'https://github.com/ady-exe/lilt');
  assert.equal(GITHUB_BUTTON_LABEL, 'View in GitHub');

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

test('optional Spotify button and links follow preferences while View in GitHub always stays', () => {
  const plain = buildActivity(input({ listenButton: false, links: false }));
  assert.deepEqual(plain.payload.buttons, [{ label: 'View in GitHub', url: PUBLIC_PAGE_URL }]);
  assert.equal('details_url' in plain.payload, false);
  assert.equal('state_url' in plain.payload, false);
  assert.equal(plain.payload.assets?.large_url, undefined);
  assert.equal(plain.payload.assets?.large_image, track.artworkUrl);

  const insecure = buildActivity(
    input({ track: { ...track, url: 'http://insecure.test/track', artworkUrl: '' } }),
  );
  assert.deepEqual(insecure.payload.buttons, [{ label: 'View in GitHub', url: PUBLIC_PAGE_URL }]);
  assert.equal('details_url' in insecure.payload, false);
  assert.equal('state_url' in insecure.payload, false);
  assert.equal('assets' in insecure.payload, false);

  const song = buildActivity(input({ cardLayout: 'song', listenButton: false }));
  assert.deepEqual(song.payload.buttons, [{ label: 'View in GitHub', url: PUBLIC_PAGE_URL }]);
  assert.equal(song.payload.details, LABEL);
  assert.equal(song.payload.state, 'Hello world', 'the button never changes the lyric fields');

  const withSpotify = buildActivity(input({ listenButton: true }));
  assert.equal(withSpotify.payload.buttons?.length, 2, 'Discord allows two activity buttons');
  assert.equal(withSpotify.payload.details, 'Hello world');
  assert.equal(withSpotify.payload.state, LABEL);
});

test('buildActivity leaves the album out of the cover art', () => {
  const withAlbum = buildActivity(input({ track: { ...track, album: 'Whole Lotta Red' } }));
  assert.deepEqual(withAlbum.payload.assets, {
    large_image: 'https://img.test/cover.jpg',
    large_url: track.url,
  });
  assert.equal('large_text' in (withAlbum.payload.assets ?? {}), false);

  const noAlbum = buildActivity(input({ track: { ...track, album: '  ' } }));
  assert.equal('large_text' in (noAlbum.payload.assets ?? {}), false);

  const nothing = buildActivity(input({ cardLayout: 'song', track: { ...track, title: '  ', artist: '', album: '' } }));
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

  const songEmpty = buildActivity(input({ cardLayout: 'song', line: '', instrumentalText: '  ♪  ' }));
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

test('a lyric is sent whole up to the 128-character Discord limit', () => {
  const full = buildActivity(input({ line: LONG_LYRIC }));
  assert.equal(full.payload.details, LONG_LYRIC, 'a lyric longer than 34 characters is not pre-clipped');
  assert.equal(full.payload.state, LABEL);

  const exact = buildActivity(input({ line: 'a'.repeat(MAX_TEXT) }));
  assert.equal(exact.payload.details, 'a'.repeat(MAX_TEXT), 'a lyric that exactly fits is not clipped');
  assert.equal(exact.payload.state, LABEL);

  const longer = buildActivity(input({ line: 'b'.repeat(MAX_TEXT + 1) }));
  assert.equal(longer.payload.details, `${'b'.repeat(MAX_TEXT - 1)}…`);
  assert.equal(Array.from(longer.payload.details).length, MAX_TEXT);
  assert.equal(longer.payload.state, LABEL);

  const emoji = buildActivity(input({ line: '😀'.repeat(40) }));
  assert.equal(emoji.payload.details, '😀'.repeat(40), '40 emoji fit well inside 128 code points');
  assert.equal(emoji.payload.state, LABEL);
});

test('song-first layout keeps the song and artist on top and sends the lyric below', () => {
  const short = buildActivity(input({ cardLayout: 'song', line: 'Hello world' }));
  assert.equal(short.payload.details, LABEL);
  assert.equal(short.payload.state, 'Hello world');
  assert.equal('large_text' in (short.payload.assets ?? {}), false);

  const long = buildActivity(input({ cardLayout: 'song', line: LONG_LYRIC }));
  assert.equal(long.payload.details, LABEL, 'the top line never swaps with the lyric');
  assert.equal(long.payload.state, LONG_LYRIC, 'the lyric is sent whole up to the API limit');
  assert.equal('large_text' in (long.payload.assets ?? {}), false);

  const exact = buildActivity(input({ cardLayout: 'song', line: 'a'.repeat(MAX_TEXT) }));
  assert.equal(exact.payload.state, 'a'.repeat(MAX_TEXT), 'a lyric that exactly fits is not clipped');

  const clipped = buildActivity(input({ cardLayout: 'song', line: 'c'.repeat(MAX_TEXT + 1) }));
  assert.equal(Array.from(clipped.payload.state).length, MAX_TEXT);
  assert.ok(clipped.payload.state.endsWith('…'));
});

test('lyric-first layout leads with the lyric and puts the song below', () => {
  const short = buildActivity(input({ line: 'Hello world' }));
  assert.equal(short.payload.details, 'Hello world');
  assert.equal(short.payload.state, LABEL);
  assert.equal('large_text' in (short.payload.assets ?? {}), false);

  const full = buildActivity(input({ line: LONG_LYRIC }));
  assert.equal(full.payload.details, LONG_LYRIC);
  assert.equal(full.payload.state, LABEL);
  assert.equal('large_text' in (full.payload.assets ?? {}), false);

  const app = buildActivity(input({ statusDisplay: 'app', line: LONG_LYRIC }));
  assert.equal(app.payload.details, full.payload.details, 'app status text shares the lyric-first card');
  assert.equal(app.payload.state, full.payload.state);
  assert.equal(app.payload.status_display_type, 0);
});

test('a long lyric stays on its own line and never swaps places with the song', () => {
  const lyric = buildActivity(input({ line: LONG_LYRIC }));
  assert.equal(lyric.payload.details, LONG_LYRIC, 'the lyric stays on top and is not clipped at 34 characters');
  assert.equal(lyric.payload.state, LABEL, 'the song stays on the bottom line');
  assert.deepEqual(lyric.payload.assets, {
    large_image: 'https://img.test/cover.jpg',
    large_url: track.url,
  });
  assert.equal(lyric.payload.details_url, track.url);
  assert.equal(lyric.payload.state_url, track.url, 'both card lines stay clickable');
  assert.deepEqual(lyric.payload.buttons, [
    { label: 'Listen on Spotify', url: track.url },
    { label: 'View in GitHub', url: PUBLIC_PAGE_URL },
  ]);

  const app = buildActivity(input({ statusDisplay: 'app', line: LONG_LYRIC }));
  assert.equal(app.payload.details, lyric.payload.details);
  assert.equal(app.payload.state, lyric.payload.state);
  assert.equal(app.payload.status_display_type, 0);
  assert.equal('large_text' in (app.payload.assets ?? {}), false);

  const song = buildActivity(input({ cardLayout: 'song', line: LONG_LYRIC }));
  assert.equal(song.payload.details, LABEL, 'song-first layout keeps the title on top');
  assert.equal(song.payload.state, LONG_LYRIC, 'and the same full lyric below');
  assert.equal('large_text' in (song.payload.assets ?? {}), false);
});

test('a very long or emoji lyric is clipped on its own line without breaking surrogate pairs', () => {
  const long = buildActivity(input({ line: 'L'.repeat(300) }));
  assert.equal(Array.from(long.payload.details).length, MAX_TEXT);
  assert.ok(long.payload.details.endsWith('…'));
  assert.equal(long.payload.state, LABEL);
  assert.equal('large_text' in (long.payload.assets ?? {}), false);
  assert.equal(long.payload.details_url, track.url);
  assert.equal(long.payload.state_url, track.url);

  const emoji = buildActivity(input({ line: '😀'.repeat(300), cardLayout: 'song' }));
  assert.equal(Array.from(emoji.payload.state).length, MAX_TEXT);
  assert.equal(emoji.payload.state.length, (MAX_TEXT - 1) * 2 + 1, 'no broken surrogate pairs');
  assert.equal(emoji.payload.details, LABEL);
  assert.equal('large_text' in (emoji.payload.assets ?? {}), false);
});

test('buildActivity truncates long titles at the API limit and sends long lyrics up to it', () => {
  const longTrack = { ...track, title: 'T'.repeat(100), artist: 'A'.repeat(100) };

  const lyricFirst = buildActivity(input({ track: longTrack, line: 'Short lyric' }));
  assert.equal(lyricFirst.payload.details, 'Short lyric');
  assert.equal(Array.from(lyricFirst.payload.state).length, MAX_TEXT);
  assert.ok(lyricFirst.payload.state.endsWith('…'));
  assert.equal('large_text' in (lyricFirst.payload.assets ?? {}), false);

  const songFirst = buildActivity(input({ track: longTrack, line: 'Short lyric', cardLayout: 'song' }));
  assert.equal(Array.from(songFirst.payload.details).length, MAX_TEXT);
  assert.ok(songFirst.payload.details.endsWith('…'));
  assert.equal(songFirst.payload.state, 'Short lyric');
  assert.equal('large_text' in (songFirst.payload.assets ?? {}), false);

  const longLyric = buildActivity(input({ track: longTrack, line: 'L'.repeat(MAX_TEXT + 20) }));
  assert.equal(Array.from(longLyric.payload.details).length, MAX_TEXT);
  assert.ok(longLyric.payload.details.endsWith('…'));
  assert.equal(Array.from(longLyric.payload.state).length, MAX_TEXT, 'the song below keeps the API limit');
  assert.ok(longLyric.payload.state.endsWith('…'));
  assert.equal('large_text' in (longLyric.payload.assets ?? {}), false);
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

  const songStatus = buildActivity(input({ statusDisplay: 'song' }));
  assert.notEqual(base.signature, songStatus.signature, 'a different member-list choice is a different activity');

  const songCard = buildActivity(input({ cardLayout: 'song' }));
  assert.notEqual(base.signature, songCard.signature, 'a different card layout is a different activity');
});

test('card layout and member-list status text are independent choices', () => {
  // statusDisplayType: 0 = app name, 1 = state, 2 = details.
  // Lyric-first card: details = lyric, state = song.
  assert.equal(buildActivity(input()).payload.status_display_type, 2, 'default: lyric on top and in member lists');
  assert.equal(buildActivity(input({ cardLayout: 'lyric', statusDisplay: 'lyric' })).payload.status_display_type, 2);
  assert.equal(buildActivity(input({ cardLayout: 'lyric', statusDisplay: 'song' })).payload.status_display_type, 1);
  assert.equal(buildActivity(input({ cardLayout: 'lyric', statusDisplay: 'app' })).payload.status_display_type, 0);

  // Song-first card: details = song, state = lyric.
  assert.equal(buildActivity(input({ cardLayout: 'song', statusDisplay: 'song' })).payload.status_display_type, 2);
  assert.equal(buildActivity(input({ cardLayout: 'song', statusDisplay: 'lyric' })).payload.status_display_type, 1);
  assert.equal(buildActivity(input({ cardLayout: 'song', statusDisplay: 'app' })).payload.status_display_type, 0);

  // Member-list choices never reorder the card lines.
  const lyricFirst = buildActivity(input({ line: 'Hello world' }));
  for (const statusDisplay of ['song', 'lyric', 'app'] as const) {
    const result = buildActivity(input({ cardLayout: 'lyric', statusDisplay, line: 'Hello world' }));
    assert.equal(result.payload.details, lyricFirst.payload.details, `lyric stays on top for ${statusDisplay}`);
    assert.equal(result.payload.state, lyricFirst.payload.state, `song stays below for ${statusDisplay}`);
    assert.equal('large_text' in (result.payload.assets ?? {}), false);
  }

  // Card layout never changes which content member lists show.
  for (const cardLayout of ['lyric', 'song'] as const) {
    const songResult = buildActivity(input({ cardLayout, statusDisplay: 'song', line: 'Hello world' }));
    const lyricResult = buildActivity(input({ cardLayout, statusDisplay: 'lyric', line: 'Hello world' }));
    const appResult = buildActivity(input({ cardLayout, statusDisplay: 'app', line: 'Hello world' }));
    assert.equal((songResult.payload.status_display_type === 2 ? songResult.payload.details : songResult.payload.state), LABEL);
    assert.equal((lyricResult.payload.status_display_type === 2 ? lyricResult.payload.details : lyricResult.payload.state), 'Hello world');
    assert.equal(appResult.payload.status_display_type, 0);
    assert.equal('large_text' in (appResult.payload.assets ?? {}), false);
  }

  // The key combination from the old presets: a song-first card that still
  // shows the lyric after "Listening to…" in member lists.
  const mixed = buildActivity(input({ cardLayout: 'song', statusDisplay: 'lyric', line: 'Hello world' }));
  assert.equal(mixed.payload.details, LABEL, 'song on top');
  assert.equal(mixed.payload.state, 'Hello world', 'lyric below');
  assert.equal(mixed.payload.status_display_type, 1, 'member lists show the state field, which holds the lyric');

  const mixedSong = buildActivity(input({ cardLayout: 'lyric', statusDisplay: 'song', line: 'Hello world' }));
  assert.equal(mixedSong.payload.details, 'Hello world', 'lyric on top');
  assert.equal(mixedSong.payload.state, LABEL, 'song below');
  assert.equal(mixedSong.payload.status_display_type, 1, 'member lists show the state field, which holds the song');

  assert.notEqual(mixed.signature, mixedSong.signature);
  assert.notEqual(buildActivity(input({ cardLayout: 'song' })).signature, buildActivity(input({ statusDisplay: 'song' })).signature);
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
    buttons: [
      { label: 'Listen on Spotify', url: track.url },
      { label: 'View in GitHub', url: PUBLIC_PAGE_URL },
    ],
    example: false,
  });

  const song = previewActivity(
    buildActivity(input({ line: 'Hello world', cardLayout: 'song', statusDisplay: 'song' })),
    'song',
  );
  assert.equal(song.statusLine, LABEL);
  assert.equal(song.details, LABEL);
  assert.equal(song.state, 'Hello world');

  const lyricCardSongStatus = previewActivity(
    buildActivity(input({ line: 'Hello world', cardLayout: 'lyric', statusDisplay: 'song' })),
    'song',
  );
  assert.equal(lyricCardSongStatus.statusLine, LABEL, 'member lists show the song while the lyric stays on top');
  assert.equal(lyricCardSongStatus.details, 'Hello world');
  assert.equal(lyricCardSongStatus.state, LABEL);

  const songCardLyricStatus = previewActivity(
    buildActivity(input({ line: 'Hello world', cardLayout: 'song', statusDisplay: 'lyric' })),
    'lyric',
  );
  assert.equal(songCardLyricStatus.statusLine, 'Hello world', 'member lists show the lyric while the song stays on top');
  assert.equal(songCardLyricStatus.details, LABEL);
  assert.equal(songCardLyricStatus.state, 'Hello world');

  const long = previewActivity(buildActivity(input({ line: LONG_LYRIC })), 'lyric');
  assert.equal(long.statusLine, LONG_LYRIC, 'the member list and top line share the full lyric');
  assert.equal(long.details, LONG_LYRIC);
  assert.equal(long.state, LABEL, 'the song stays on the bottom line');

  const app = previewActivity(buildActivity(input({ statusDisplay: 'app', line: 'Hello world' })), 'app', {
    example: true,
  });
  assert.equal(app.statusLine, 'Lilt', 'the app choice shows the Discord application name');
  assert.equal(app.details, 'Hello world');
  assert.equal(app.example, true);

  const appSongFirst = previewActivity(
    buildActivity(input({ cardLayout: 'song', statusDisplay: 'app', line: 'Hello world' })),
    'app',
  );
  assert.equal(appSongFirst.statusLine, 'Lilt', 'app status text works with either card layout');
  assert.equal(appSongFirst.details, LABEL);
  assert.equal(appSongFirst.state, 'Hello world');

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
  assert.deepEqual(
    plain.buttons,
    [{ label: 'View in GitHub', url: PUBLIC_PAGE_URL }],
    'the GitHub button stays in the preview when Spotify is disabled',
  );
});

test('isArtworkOnlyChange spots cosmetic art updates and ignores everything else', () => {
  const noArt = buildActivity(input({ track: { ...track, artworkUrl: '' } }));
  const withArt = buildActivity(input());
  assert.equal(isArtworkOnlyChange(noArt, withArt), true, 'art arriving is cosmetic');
  assert.equal(isArtworkOnlyChange(withArt, noArt), true, 'art being dropped is cosmetic');
  assert.equal(isArtworkOnlyChange(withArt, withArt), false, 'an unchanged activity is not a deferred edit');

  const otherArt = buildActivity(input({ track: { ...track, artworkUrl: 'https://img.test/other.jpg' } }));
  assert.equal(isArtworkOnlyChange(withArt, otherArt), true, 'a different cover URL is cosmetic');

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
  assert.deepEqual(result.payload.buttons, [{ label: 'View in GitHub', url: PUBLIC_PAGE_URL }]);
  assert.equal(typeof result.signature, 'string');

  assert.equal(buildTestActivity('song').payload.status_display_type, 2);
  assert.equal(buildTestActivity('lyric').payload.status_display_type, 2);
  assert.equal(buildTestActivity('app').payload.status_display_type, 0);
  assert.equal(buildTestActivity('lyric').signature, result.signature, 'lyric is the default test status');
  assert.notEqual(buildTestActivity('app').signature, result.signature);
});
