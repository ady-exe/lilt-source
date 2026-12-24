import assert from 'node:assert/strict';
import test from 'node:test';
import {
  LRCLIB_USER_AGENT,
  MAX_DURATION_DIFF_MS,
  cleanTitle,
  pickBestSynced,
  primaryArtist,
  lookupLyrics,
  type LyricsQuery,
} from '../src/lyrics/lrclib.ts';
import { headerValue, jsonResponse, makeFetchSpy } from './helpers.ts';

const BASE = 'https://lrclib.test/api';
const query: LyricsQuery = { title: 'Test Song', artist: 'The Artist', album: 'The Album', durationMs: 200_000 };

const syncedRecord = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  id: 42,
  trackName: 'Test Song',
  artistName: 'The Artist',
  duration: 200,
  syncedLyrics: '[00:01.00]Hello\n[00:03.00]World',
  ...overrides,
});

test('cleanTitle removes edition, feature and remaster suffixes', () => {
  assert.equal(cleanTitle('Test Song (Remastered 2011)'), 'Test Song');
  assert.equal(cleanTitle('Test Song (feat. Guest)'), 'Test Song');
  assert.equal(cleanTitle('Test Song [Live]'), 'Test Song');
  assert.equal(cleanTitle('Test Song - Live at Wembley'), 'Test Song');
  assert.equal(cleanTitle('Test Song - Radio Edit'), 'Test Song');
  assert.equal(cleanTitle('Test Song - 2011 Remaster'), 'Test Song - 2011 Remaster');
  assert.equal(cleanTitle('  Plain   Title  '), 'Plain Title');
  assert.equal(cleanTitle('(feat. Only Suffix)'), '(feat. Only Suffix)');
});

test('primaryArtist keeps only the first credited artist', () => {
  assert.equal(primaryArtist('The Artist feat. Guest'), 'The Artist');
  assert.equal(primaryArtist('The Artist ft. Guest'), 'The Artist');
  assert.equal(primaryArtist('Daft Punk, Pharrell Williams & Nile Rodgers'), 'Daft Punk');
  assert.equal(primaryArtist('Simon & Garfunkel'), 'Simon');
  assert.equal(primaryArtist('M83'), 'M83');
});

test('pickBestSynced prefers a close length and the right artist', () => {
  const best = pickBestSynced(
    [
      { id: 1, trackName: 'Test Song', artistName: 'The Artist', duration: 211, syncedLyrics: '[00:01.00]too far apart' },
      { id: 2, trackName: 'Test Song', artistName: 'The Artist', duration: 200.5, syncedLyrics: '[00:01.00]best' },
      { id: 3, trackName: 'Test Song', artistName: 'Some Cover Band', duration: 200, syncedLyrics: '[00:01.00]cover' },
      { id: 4, trackName: 'Different Title', artistName: 'The Artist', duration: 200, syncedLyrics: '[00:01.00]wrong song' },
      { id: 5, trackName: 'Test Song', artistName: 'The Artist', duration: 200, syncedLyrics: '   ' },
      { id: 6, trackName: 'Test Song', artistName: 'The Artist', duration: 200, instrumental: true, syncedLyrics: '[00:01.00]x' },
      { id: 7, trackName: 'Test Song', artistName: 'The Artist', syncedLyrics: '[00:01.00]unknown length' },
      { id: 8, trackName: 'Test Song (Remastered 2011)', artistName: 'The Artist', duration: 199.5, syncedLyrics: '[00:01.00]suffix' },
      'not a record',
      null,
    ],
    query,
  ) as { id?: number } | null;

  assert.equal(best?.id, 2);
});

test('pickBestSynced rejects length differences beyond the limit and handles empty input', () => {
  assert.equal(MAX_DURATION_DIFF_MS, 10_000);
  const tooLong = [{ id: 1, trackName: 'Test Song', artistName: 'The Artist', duration: 210.1, syncedLyrics: '[00:01.00]x' }];
  assert.equal(pickBestSynced(tooLong, query), null);
  assert.equal(pickBestSynced([], query), null);
  assert.equal(pickBestSynced([{ trackName: 'Test Song', syncedLyrics: '[00:01.00]x' }], query), null);
});

test('lookupLyrics returns an exact match without searching', async () => {
  const { fetchImpl, calls } = makeFetchSpy((url) =>
    url.pathname === '/api/get'
      ? jsonResponse(syncedRecord())
      : jsonResponse({ error: 'should not be called' }, 500),
  );

  const result = await lookupLyrics(query, { fetchImpl, baseUrl: BASE, userAgent: 'Lilt/test' });
  assert.equal(result.kind, 'synced');
  if (result.kind !== 'synced') return;
  assert.deepEqual(result.lines, [
    { timeMs: 1000, text: 'Hello' },
    { timeMs: 3000, text: 'World' },
  ]);
  assert.equal(result.matched, 'Test Song — The Artist');
  assert.equal(result.id, 42);

  assert.equal(calls.length, 1);
  const call = calls[0]!;
  assert.equal(call.url.origin + call.url.pathname, `${BASE}/get`);
  assert.equal(call.url.searchParams.get('artist_name'), 'The Artist');
  assert.equal(call.url.searchParams.get('track_name'), 'Test Song');
  assert.equal(call.url.searchParams.get('album_name'), 'The Album');
  assert.equal(call.url.searchParams.get('duration'), '200');
  assert.equal(headerValue(call.init, 'User-Agent'), 'Lilt/test');
  assert.equal(headerValue(call.init, 'Accept'), 'application/json');
});

test('lookupLyrics uses a sensible default User-Agent', async () => {
  const { fetchImpl, calls } = makeFetchSpy(() => jsonResponse(syncedRecord()));
  await lookupLyrics(query, { fetchImpl, baseUrl: BASE });
  assert.equal(headerValue(calls[0]!.init, 'User-Agent'), LRCLIB_USER_AGENT);
  assert.match(LRCLIB_USER_AGENT, /^Lilt\/.+\(https:\/\/github\.com\/ady-exe\/lilt\)$/);
});

test('lookupLyrics reports instrumental tracks from the exact lookup', async () => {
  const { fetchImpl, calls } = makeFetchSpy(() =>
    jsonResponse({ id: 1, trackName: 'Test Song', artistName: 'The Artist', duration: 200, instrumental: true, syncedLyrics: null }),
  );
  const result = await lookupLyrics(query, { fetchImpl, baseUrl: BASE });
  assert.deepEqual(result, { kind: 'instrumental' });
  assert.equal(calls.length, 1);
});

test('lookupLyrics falls back to a cleaned-up search and picks the best candidate', async () => {
  const messyQuery: LyricsQuery = {
    title: 'Test Song (Remastered 2011)',
    artist: 'The Artist feat. Guest',
    album: 'The Album',
    durationMs: 200_000,
  };
  const { fetchImpl, calls } = makeFetchSpy((url) => {
    if (url.pathname === '/api/get') return jsonResponse({}, 404);
    assert.equal(url.searchParams.get('q'), null, 'the broad search should not be needed');
    return jsonResponse([
      { id: 3, trackName: 'Test Song', artistName: 'Some Cover Band', duration: 200, syncedLyrics: '[00:01.00]Cover' },
      { id: 7, trackName: 'Test Song', artistName: 'The Artist', duration: 200.4, syncedLyrics: '[00:02.00]Found it' },
    ]);
  });

  const result = await lookupLyrics(messyQuery, { fetchImpl, baseUrl: BASE });
  assert.equal(result.kind, 'synced');
  if (result.kind !== 'synced') return;
  assert.equal(result.id, 7);
  assert.deepEqual(result.lines, [{ timeMs: 2000, text: 'Found it' }]);

  assert.equal(calls.length, 2);
  const search = calls[1]!;
  assert.equal(search.url.pathname, '/api/search');
  assert.equal(search.url.searchParams.get('track_name'), 'Test Song');
  assert.equal(search.url.searchParams.get('artist_name'), 'The Artist');
});

test('lookupLyrics falls through when the exact record has no synced lyrics', async () => {
  const { fetchImpl, calls } = makeFetchSpy((url) => {
    if (url.pathname === '/api/get') {
      return jsonResponse({ id: 1, trackName: 'Test Song', artistName: 'The Artist', duration: 200, syncedLyrics: null });
    }
    return jsonResponse([syncedRecord({ id: 9, trackName: 'Test Song', duration: 200.2 })]);
  });

  const result = await lookupLyrics(query, { fetchImpl, baseUrl: BASE });
  assert.equal(result.kind, 'synced');
  assert.equal(result.kind === 'synced' ? result.id : null, 9);
  assert.equal(calls.length, 2);
});

test('lookupLyrics tries one broad free-text search when the normal search is empty', async () => {
  const { fetchImpl, calls } = makeFetchSpy((url) => {
    if (url.pathname === '/api/get') return jsonResponse({}, 404);
    if (url.searchParams.get('q') === null) return jsonResponse([]);
    return jsonResponse([syncedRecord({ id: 11 })]);
  });

  const result = await lookupLyrics(query, { fetchImpl, baseUrl: BASE });
  assert.equal(result.kind, 'synced');
  assert.equal(result.kind === 'synced' ? result.id : null, 11);
  assert.equal(calls.length, 3);
  assert.equal(calls[2]!.url.searchParams.get('q'), 'Test Song The Artist');
});

test('lookupLyrics distinguishes not found, no synced lyrics and instrumentals in search results', async () => {
  const everySearchEmpty = makeFetchSpy((url) => (url.pathname === '/api/get' ? jsonResponse({}, 404) : jsonResponse([])));
  const empty = await lookupLyrics(query, { fetchImpl: everySearchEmpty.fetchImpl, baseUrl: BASE });
  assert.deepEqual(empty, { kind: 'not-found' });
  assert.equal(everySearchEmpty.calls.length, 3);

  const noLyrics = makeFetchSpy((url) =>
    url.pathname === '/api/get'
      ? jsonResponse({}, 404)
      : jsonResponse([{ trackName: 'Test Song', artistName: 'The Artist', duration: 200, syncedLyrics: '' }]),
  );
  assert.deepEqual(await lookupLyrics(query, { fetchImpl: noLyrics.fetchImpl, baseUrl: BASE }), {
    kind: 'no-synced-lyrics',
  });
  assert.equal(noLyrics.calls.length, 2);

  const searchInstrumental = makeFetchSpy((url) =>
    url.pathname === '/api/get'
      ? jsonResponse({}, 404)
      : jsonResponse([{ trackName: 'Test Song', artistName: 'The Artist', duration: 200.2, instrumental: true }]),
  );
  assert.deepEqual(await lookupLyrics(query, { fetchImpl: searchInstrumental.fetchImpl, baseUrl: BASE }), {
    kind: 'instrumental',
  });
});

test('lookupLyrics handles 404 search responses as no results', async () => {
  const { fetchImpl, calls } = makeFetchSpy(() => jsonResponse({}, 404));
  assert.deepEqual(await lookupLyrics(query, { fetchImpl, baseUrl: BASE }), { kind: 'not-found' });
  assert.equal(calls.length, 3);
});

test('lookupLyrics turns network failures and bad responses into readable errors', async () => {
  const offline = makeFetchSpy(() => {
    throw new TypeError('fetch failed');
  });
  await assert.rejects(lookupLyrics(query, { fetchImpl: offline.fetchImpl, baseUrl: BASE, retries: 0 }), /Could not reach LRCLIB/);

  const failing = makeFetchSpy(() => jsonResponse({ error: 'boom' }, 500));
  await assert.rejects(lookupLyrics(query, { fetchImpl: failing.fetchImpl, baseUrl: BASE, retries: 0 }), /HTTP 500/);

  const limited = makeFetchSpy(() => jsonResponse({ error: 'slow down' }, 429));
  await assert.rejects(lookupLyrics(query, { fetchImpl: limited.fetchImpl, baseUrl: BASE, retries: 0 }), /rate limiting/);

  const garbled = makeFetchSpy(() => new Response('<html>nope</html>', { status: 200 }));
  await assert.rejects(lookupLyrics(query, { fetchImpl: garbled.fetchImpl, baseUrl: BASE, retries: 0 }), /could not read/);
});

test('lookupLyrics retries a temporary server error once by default', async () => {
  let getCalls = 0;
  const { fetchImpl } = makeFetchSpy((url) => {
    if (url.pathname === '/api/get') {
      getCalls++;
      if (getCalls === 1) return jsonResponse({ error: 'busy' }, 503);
    }
    return jsonResponse(syncedRecord({ id: 5 }));
  });

  const started = Date.now();
  const result = await lookupLyrics({ ...query, album: '', durationMs: 0 }, { fetchImpl, baseUrl: BASE });
  assert.equal(result.kind, 'synced');
  assert.equal(result.kind === 'synced' ? result.id : null, 5);
  assert.equal(getCalls, 2);
  assert.ok(Date.now() - started >= 600, 'a retry should wait briefly before trying again');
});
