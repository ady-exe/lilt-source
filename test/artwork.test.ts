import assert from 'node:assert/strict';
import test from 'node:test';
import { ArtworkService, artworkSearchUrl, lookupArtwork, pickArtwork } from '../src/artwork.ts';
import type { Track } from '../src/types.ts';
import { jsonResponse, makeFetchSpy } from './helpers.ts';

function track(overrides: Partial<Track> = {}): Track {
  return {
    id: 'smtc:The Weeknd|Blinding Lights',
    kind: 'track',
    title: 'Blinding Lights',
    artist: 'The Weeknd',
    album: 'After Hours',
    artworkUrl: '',
    url: 'https://open.spotify.com/search/Blinding%20Lights',
    durationMs: 200_040,
    isLocal: false,
    ...overrides,
  };
}

function result(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    trackName: 'Blinding Lights',
    artistName: 'The Weeknd',
    artworkUrl100: 'https://is1-ssl.mzstatic.com/image/thumb/cover/100x100bb.jpg',
    ...overrides,
  };
}

test('artworkSearchUrl asks iTunes for songs matching the tidied title and artist', () => {
  const url = new URL(
    artworkSearchUrl(
      track({ title: 'Blinding Lights (Remastered 2011)', artist: 'The Weeknd, Someone Else' }),
    ),
  );
  assert.equal(`${url.origin}${url.pathname}`, 'https://itunes.apple.com/search');
  assert.equal(url.searchParams.get('term'), 'Blinding Lights The Weeknd');
  assert.equal(url.searchParams.get('media'), 'music');
  assert.equal(url.searchParams.get('entity'), 'song');
  assert.equal(url.searchParams.get('limit'), '10');
});

test('pickArtwork upgrades the artwork URL and skips wrong versions first', () => {
  const body = {
    resultCount: 2,
    results: [
      result({ trackName: 'Blinding Lights (Remix)', artistName: 'The Weeknd & ROSALÍA' }),
      result({ artworkUrl100: 'https://is1-ssl.mzstatic.com/image/thumb/right/100x100bb.jpg' }),
    ],
  };
  assert.equal(
    pickArtwork(body, track()),
    'https://is1-ssl.mzstatic.com/image/thumb/right/600x600bb.jpg',
  );
});

test('pickArtwork requires both the title and the artist to really match', () => {
  // iTunes has several songs called "Pass Out", but none by Fixupboy.
  const otherArtists = {
    results: [
      result({ trackName: 'Pass Out', artistName: 'Chris Brown' }),
      result({ trackName: 'Pass Out', artistName: 'Robert DeLong' }),
    ],
  };
  assert.equal(pickArtwork(otherArtists, track({ title: 'Pass Out', artist: 'Fixupboy' })), '');

  // A short artist name must not match a longer different name.
  const prefixArtist = { results: [result({ trackName: 'Song', artistName: 'Ariana Grande' })] };
  assert.equal(pickArtwork(prefixArtist, track({ title: 'Song', artist: 'A' })), '');

  // A collaboration credit still counts as the artist.
  const collaboration = { results: [result({ trackName: 'Song', artistName: 'The Weeknd & ROSALÍA' })] };
  assert.equal(
    pickArtwork(collaboration, track({ title: 'Song', artist: 'The Weeknd' })),
    'https://is1-ssl.mzstatic.com/image/thumb/cover/600x600bb.jpg',
  );

  // Edited titles match after common suffixes are removed.
  const remaster = { results: [result({ trackName: 'Song', artistName: 'Artist' })] };
  assert.equal(
    pickArtwork(remaster, track({ title: 'Song (Remastered 2011)', artist: 'Artist' })),
    'https://is1-ssl.mzstatic.com/image/thumb/cover/600x600bb.jpg',
  );
});

test('pickArtwork ignores malformed results and unsafe artwork URLs', () => {
  for (const body of [null, 'text', 42, [], {}, { results: 'nope' }]) {
    assert.equal(pickArtwork(body, track()), '');
  }
  assert.equal(pickArtwork({ results: [null, 7, { trackName: 1 }] }, track()), '');
  assert.equal(pickArtwork({ results: [result({ artworkUrl100: 'http://insecure.test/a/100x100bb.jpg' })] }, track()), '');
  assert.equal(pickArtwork({ results: [result({ artworkUrl100: '' })] }, track()), '');
  assert.equal(pickArtwork({ results: [result()] }, track({ title: '', artist: '' })), '');
});

test('lookupArtwork reports network and HTTP failures', async () => {
  let mode: 'ok' | 'throw' | 'http' | 'bad-json' = 'ok';
  const { fetchImpl, calls } = makeFetchSpy(() => {
    if (mode === 'throw') throw new TypeError('offline');
    if (mode === 'http') return jsonResponse({ error: 'busy' }, 503);
    if (mode === 'bad-json') return new Response('<html>', { status: 200 });
    return jsonResponse({ results: [result()] });
  });

  assert.equal(await lookupArtwork(track(), fetchImpl), 'https://is1-ssl.mzstatic.com/image/thumb/cover/600x600bb.jpg');
  assert.equal(calls.length, 1);

  mode = 'throw';
  await assert.rejects(lookupArtwork(track(), fetchImpl), /Could not reach the cover art lookup/);
  mode = 'http';
  await assert.rejects(lookupArtwork(track(), fetchImpl), /returned HTTP 503/);
  mode = 'bad-json';
  await assert.rejects(lookupArtwork(track(), fetchImpl), /could not read/);
});

test('ArtworkService caches hits and misses but retries after a failure', async () => {
  let calls = 0;
  let fail = true;
  const { fetchImpl } = makeFetchSpy(() => {
    calls++;
    if (fail) return new Response(null, { status: 500 });
    return calls === 1
      ? jsonResponse({ results: [] })
      : jsonResponse({ results: [result()] });
  });

  const service = new ArtworkService(fetchImpl);
  assert.equal(await service.get(track()), '', 'a failure is treated as no art');
  assert.equal(calls, 1);

  fail = false;
  const [first, second] = await Promise.all([service.get(track()), service.get(track())]);
  assert.equal(first, 'https://is1-ssl.mzstatic.com/image/thumb/cover/600x600bb.jpg');
  assert.equal(second, first);
  assert.equal(calls, 2, 'concurrent lookups share one request');

  assert.equal(await service.get(track()), first);
  assert.equal(calls, 2, 'the found artwork is cached');

  const miss = track({ id: 'smtc:Other|Missing', title: 'Missing', artist: 'Nobody' });
  assert.equal(await service.get(miss), '');
  assert.equal(await service.get(miss), '');
  assert.equal(calls, 3, 'a miss is cached too');

  assert.equal(await service.get(track({ artworkUrl: 'https://img.test/given.jpg' })), 'https://img.test/given.jpg');
  assert.equal(await service.get(track({ kind: 'episode' })), '');
  assert.equal(calls, 3, 'given artwork and non-tracks need no lookup');
});
