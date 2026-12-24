import assert from 'node:assert/strict';
import test from 'node:test';
import { LOADING_LYRICS_TEXT, NO_LYRICS_TEXT } from '../src/config.ts';
import { parseLrc } from '../src/lyrics/lrc.ts';
import { LyricsService, lrclibFetcher, type LyricsFetcher } from '../src/lyrics/service.ts';
import type { LookupResult } from '../src/lyrics/lrclib.ts';
import { silentLog } from '../src/log.ts';
import { clampPosition, lyricDisplayFor } from '../src/nowPlaying.ts';
import { trackKey } from '../src/track.ts';
import type { CurrentLyrics, Track } from '../src/types.ts';
import { jsonResponse, makeFetchSpy, sleep } from './helpers.ts';

function track(overrides: Partial<Track> = {}): Track {
  return {
    id: 'track-1',
    kind: 'track',
    title: 'Test Song',
    artist: 'Test Artist',
    album: 'Test Album',
    artworkUrl: 'https://img.test/cover.jpg',
    url: 'https://open.spotify.com/track/track-1',
    durationMs: 10_000,
    isLocal: false,
    ...overrides,
  };
}

const lines = parseLrc('[00:01.00]  One  \n[00:03.00]Two\n[00:05.00]');

test('clampPosition keeps positions inside the track', () => {
  assert.equal(clampPosition(-50, 10_000), 0);
  assert.equal(clampPosition(4000, 10_000), 4000);
  assert.equal(clampPosition(50_000, 10_000), 10_000);
  assert.equal(clampPosition(4000, 0), 4000);
});

test('lyricDisplayFor shows the loading placeholder until matching lyrics exist', () => {
  const song = track();
  const wrongKey: CurrentLyrics = { key: 'something-else', status: 'synced', lines, matched: 'Other' };

  for (const lyrics of [null, wrongKey, { key: trackKey(song), status: 'loading' } as const]) {
    const display = lyricDisplayFor(lyrics, song, 4000, '♪ ♪');
    assert.equal(display.status, 'loading');
    assert.equal(display.line, LOADING_LYRICS_TEXT);
  }

  const detailed = lyricDisplayFor({ key: trackKey(song), status: 'loading' }, song, 4000, '♪ ♪');
  assert.match(detailed.detail, /LRCLIB|Looking up/);
});

test('lyricDisplayFor picks the active lyric line and falls back to the instrumental text', () => {
  const song = track();
  const lyrics: CurrentLyrics = { key: trackKey(song), status: 'synced', lines, matched: 'Test Song — Test Artist' };

  assert.equal(lyricDisplayFor(lyrics, song, 0, '♪ ♪').line, '♪ ♪', 'before the first line');
  assert.equal(lyricDisplayFor(lyrics, song, 1000, '♪ ♪').line, 'One');
  assert.equal(lyricDisplayFor(lyrics, song, 2500, '♪ ♪').line, 'One');
  assert.equal(lyricDisplayFor(lyrics, song, 3000, '♪ ♪').line, 'Two');
  assert.equal(lyricDisplayFor(lyrics, song, 5000, '~ ~').line, '~ ~', 'explicit breaks use the instrumental text');
  assert.equal(lyricDisplayFor(lyrics, song, 100_000, '~ ~').line, '~ ~', 'after the end of the track');

  const shown = lyricDisplayFor(lyrics, song, 3000, '♪ ♪');
  assert.equal(shown.status, 'synced');
  assert.equal(shown.detail, 'Test Song — Test Artist');
});

test('lyricDisplayFor explains instrumental, missing and failed lookups', () => {
  const song = track();

  const instrumental = lyricDisplayFor({ key: trackKey(song), status: 'instrumental' }, song, 1000, '♪ ♪');
  assert.deepEqual(instrumental, { status: 'instrumental', line: '♪ ♪', detail: 'Instrumental track' });

  const notFound = lyricDisplayFor({ key: trackKey(song), status: 'unavailable', reason: 'not-found' }, song, 1000, '♪ ♪');
  assert.equal(notFound.status, 'unavailable');
  assert.equal(notFound.line, NO_LYRICS_TEXT);
  assert.match(notFound.detail, /No lyrics found/);

  const noSynced = lyricDisplayFor({ key: trackKey(song), status: 'unavailable', reason: 'no-synced-lyrics' }, song, 1000, '♪ ♪');
  assert.match(noSynced.detail, /no synced lyrics/);

  const episode = track({ kind: 'episode' });
  const notATrack = lyricDisplayFor({ key: trackKey(episode), status: 'unavailable', reason: 'not-a-track' }, episode, 1000, '♪ ♪');
  assert.match(notATrack.detail, /only available for music tracks/);

  const failed = lyricDisplayFor({ key: trackKey(song), status: 'error', message: 'LRCLIB returned HTTP 500.' }, song, 1000, '♪ ♪');
  assert.equal(failed.status, 'error');
  assert.equal(failed.line, NO_LYRICS_TEXT);
  assert.equal(failed.detail, 'LRCLIB returned HTTP 500.');
});

test('LyricsService fetches once per track and shares in-flight lookups', async () => {
  let calls = 0;
  const fetcher: LyricsFetcher = async (song) => {
    calls++;
    await sleep(15);
    return { kind: 'synced', lines, matched: `${song.title} — ${song.artist}`, id: 1 } satisfies LookupResult;
  };
  const service = new LyricsService(fetcher, silentLog);
  const song = track();

  const [first, second] = await Promise.all([service.get(song), service.get(song)]);
  const third = await service.get(song);

  assert.equal(calls, 1);
  assert.equal(first, second);
  assert.equal(second, third);
  assert.equal(first.status, 'synced');
  if (first.status === 'synced') assert.equal(first.lines.length, 3);
});

test('LyricsService does not cache errors so a later retry can succeed', async () => {
  let calls = 0;
  const fetcher: LyricsFetcher = async () => {
    calls++;
    if (calls === 1) throw new Error('LRCLIB is offline');
    return { kind: 'synced', lines, matched: 'Test Song — Test Artist', id: 2 };
  };
  const service = new LyricsService(fetcher, silentLog);
  const song = track();

  const failed = await service.get(song);
  assert.deepEqual(failed, { status: 'error', message: 'LRCLIB is offline' });

  const retried = await service.get(song);
  assert.equal(retried.status, 'synced');
  assert.equal(calls, 2);

  await service.get(song);
  assert.equal(calls, 2, 'successful results are cached');
});

test('LyricsService skips podcasts without calling LRCLIB', async () => {
  let calls = 0;
  const service = new LyricsService(async () => {
    calls++;
    return { kind: 'not-found' };
  }, silentLog);

  const episode = track({ kind: 'episode', id: 'ep-1' });
  const result = await service.get(episode);
  assert.deepEqual(result, { status: 'unavailable', reason: 'not-a-track' });
  assert.equal(calls, 0);

  const cached = await service.get(episode);
  assert.deepEqual(cached, result);
  assert.equal(calls, 0);
});

test('LyricsService maps not-found, no-synced-lyrics and instrumental results', async () => {
  const outcomes: LookupResult[] = [
    { kind: 'not-found' },
    { kind: 'no-synced-lyrics' },
    { kind: 'instrumental' },
  ];
  let index = 0;
  const service = new LyricsService(async () => outcomes[index++] ?? { kind: 'not-found' }, silentLog);

  assert.deepEqual(await service.get(track({ id: 'a' })), { status: 'unavailable', reason: 'not-found' });
  assert.deepEqual(await service.get(track({ id: 'b' })), { status: 'unavailable', reason: 'no-synced-lyrics' });
  assert.deepEqual(await service.get(track({ id: 'c' })), { status: 'instrumental' });
});

test('LyricsService forgets the least recently used track when its cache is full', async () => {
  const seen: string[] = [];
  const fetcher: LyricsFetcher = async (song) => {
    seen.push(song.id);
    return { kind: 'not-found' };
  };
  const service = new LyricsService(fetcher, silentLog, 2);
  const a = track({ id: 'a' });
  const b = track({ id: 'b' });
  const c = track({ id: 'c' });

  await service.get(a);
  await service.get(b);
  await service.get(a); // a is now the most recently used
  await service.get(c); // pushes b out
  await service.get(a);
  assert.deepEqual(seen, ['a', 'b', 'c']);

  await service.get(b);
  assert.deepEqual(seen, ['a', 'b', 'c', 'b']);
});

test('lrclibFetcher turns a track into an LRCLIB query', async () => {
  const { fetchImpl, calls } = makeFetchSpy(() => jsonResponse({}, 404));
  const fetchLyrics = lrclibFetcher({ fetchImpl, retries: 0 });
  const result = await fetchLyrics(
    track({ title: 'A Song (Remastered)', artist: 'An Artist feat. Guest', album: 'An Album', durationMs: 200_000 }),
  );

  assert.deepEqual(result, { kind: 'not-found' });
  assert.equal(calls.length, 3);
  const exact = calls[0]!.url;
  assert.match(exact.pathname, /\/api\/get$/);
  assert.equal(exact.searchParams.get('track_name'), 'A Song (Remastered)');
  assert.equal(exact.searchParams.get('artist_name'), 'An Artist feat. Guest');
  assert.equal(exact.searchParams.get('album_name'), 'An Album');
  assert.equal(exact.searchParams.get('duration'), '200');
});
