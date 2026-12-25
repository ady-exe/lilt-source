import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ArtworkService,
  DEEZER_SEARCH_URL,
  ITUNES_SEARCH_URL,
  artworkSearchUrl,
  deezerSearchUrl,
  lookupArtwork,
  pickArtwork,
  pickDeezerArtwork,
} from '../src/artwork.ts';
import type { Track } from '../src/types.ts';
import { headerValue, jsonResponse, makeFetchSpy } from './helpers.ts';

const ITUNES_COVER = 'https://is1-ssl.mzstatic.com/image/thumb/cover/600x600bb.jpg';
const DEEZER_COVER = 'https://cdn-images.dzcdn.net/images/cover/cover/1000x1000-000000-80-0-0.jpg';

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

function deezerResult(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    title: 'Blinding Lights',
    artist: { name: 'The Weeknd' },
    album: { cover_xl: 'https://cdn-images.dzcdn.net/images/cover/cover/1000x1000-000000-80-0-0.jpg' },
    ...overrides,
  };
}

test('search URLs ask Deezer and iTunes for songs matching the tidied title and artist', () => {
  assert.equal(DEEZER_SEARCH_URL, 'https://api.deezer.com/search');
  assert.equal(ITUNES_SEARCH_URL, 'https://itunes.apple.com/search');
  const song = track({ title: 'Blinding Lights (Remastered 2011)', artist: 'The Weeknd, Someone Else' });

  const deezer = new URL(deezerSearchUrl(song));
  assert.equal(`${deezer.origin}${deezer.pathname}`, 'https://api.deezer.com/search');
  assert.equal(deezer.searchParams.get('q'), 'Blinding Lights The Weeknd');
  assert.equal(deezer.searchParams.get('limit'), '25');

  const itunes = new URL(artworkSearchUrl(song));
  assert.equal(`${itunes.origin}${itunes.pathname}`, 'https://itunes.apple.com/search');
  assert.equal(itunes.searchParams.get('term'), 'Blinding Lights The Weeknd');
  assert.equal(itunes.searchParams.get('media'), 'music');
  assert.equal(itunes.searchParams.get('entity'), 'song');
  assert.equal(itunes.searchParams.get('limit'), '25');
});

test('pickDeezerArtwork picks the exact title and prefers the largest https cover', () => {
  const body = {
    data: [
      deezerResult({
        title: 'Blinding Lights (Remix)',
        album: { cover_xl: 'https://cdn.test/remix.jpg' },
      }),
      deezerResult({
        album: {
          cover_xl: 'https://cdn.test/xl.jpg',
          cover_big: 'https://cdn.test/big.jpg',
        },
      }),
    ],
  };
  assert.equal(pickDeezerArtwork(body, track()), 'https://cdn.test/xl.jpg');

  const fallback = {
    data: [
      deezerResult({
        album: {
          cover_xl: 'http://insecure.test/xl.jpg',
          cover_big: '',
          cover_medium: 'https://cdn.test/medium.jpg',
          cover_small: 'https://cdn.test/small.jpg',
        },
      }),
    ],
  };
  assert.equal(pickDeezerArtwork(fallback, track()), 'https://cdn.test/medium.jpg');
});

test('pickDeezerArtwork requires a confident title and artist match and skips malformed data', () => {
  const wrongArtist = { data: [deezerResult({ artist: { name: 'Someone Else' } })] };
  assert.equal(pickDeezerArtwork(wrongArtist, track()), '');

  // A short artist name must not match a longer different name.
  const prefixArtist = {
    data: [deezerResult({ title: 'Song', artist: { name: 'Ariana Grande' } })],
  };
  assert.equal(pickDeezerArtwork(prefixArtist, track({ title: 'Song', artist: 'A' })), '');

  const collaboration = {
    data: [deezerResult({ artist: { name: 'The Weeknd & ROSALÍA' } })],
  };
  assert.equal(pickDeezerArtwork(collaboration, track()), DEEZER_COVER);

  for (const body of [null, 'text', 42, [], {}, { data: 'nope' }]) {
    assert.equal(pickDeezerArtwork(body, track()), '');
  }
  assert.equal(pickDeezerArtwork({ data: [null, 7, { title: 1 }] }, track()), '');
  assert.equal(
    pickDeezerArtwork(
      { data: [deezerResult({ album: { cover_xl: 'http://insecure.test/a.jpg' } })] },
      track(),
    ),
    '',
  );
  assert.equal(
    pickDeezerArtwork(
      { data: [deezerResult({ album: { cover_xl: 'https://cdn.test/a.jpg' } })] },
      track({ title: '', artist: '' }),
    ),
    '',
  );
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

test('pickArtwork accepts smaller artwork fields and upgrades them', () => {
  const from60 = {
    results: [
      result({
        artworkUrl100: '',
        artworkUrl60: 'https://is1-ssl.mzstatic.com/image/thumb/small/60x60bb.jpg',
      }),
    ],
  };
  assert.equal(
    pickArtwork(from60, track()),
    'https://is1-ssl.mzstatic.com/image/thumb/small/600x600bb.jpg',
  );

  const from30 = {
    results: [
      result({
        artworkUrl100: undefined,
        artworkUrl60: 'http://insecure.test/a/60x60bb.jpg',
        artworkUrl30: 'https://is1-ssl.mzstatic.com/image/thumb/tiny/30x30bb.jpg',
      }),
    ],
  };
  assert.equal(
    pickArtwork(from30, track()),
    'https://is1-ssl.mzstatic.com/image/thumb/tiny/600x600bb.jpg',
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
    ITUNES_COVER,
  );

  // Edited titles match after common suffixes are removed.
  const remaster = { results: [result({ trackName: 'Song', artistName: 'Artist' })] };
  assert.equal(
    pickArtwork(remaster, track({ title: 'Song (Remastered 2011)', artist: 'Artist' })),
    ITUNES_COVER,
  );
});

test('pickArtwork matches punctuation, apostrophes, accents and non-Latin titles', () => {
  const cases: Array<{ title: string; artist: string; candidateTitle: string; candidateArtist: string }> = [
    {
      title: "Why's this dealer?",
      artist: 'Niko B',
      candidateTitle: "Why's This Dealer?",
      candidateArtist: 'Niko B',
    },
    {
      title: 'Gods Plan',
      artist: 'Drake',
      candidateTitle: "God's Plan",
      candidateArtist: 'Drake',
    },
    {
      title: 'Cafuné',
      artist: 'Cafuné',
      candidateTitle: 'Cafune',
      candidateArtist: 'Cafune',
    },
    {
      title: '紅蓮華',
      artist: 'LiSA',
      candidateTitle: '紅蓮華',
      candidateArtist: 'LiSA',
    },
    {
      title: 'Ｔｅｋ Ｉｔ',
      artist: 'Cafuné',
      candidateTitle: 'Tek It',
      candidateArtist: 'Cafune',
    },
  ];
  for (const c of cases) {
    assert.equal(
      pickArtwork(
        { results: [result({ trackName: c.candidateTitle, artistName: c.candidateArtist })] },
        track({ title: c.title, artist: c.artist }),
      ),
      ITUNES_COVER,
      `${c.title} — ${c.artist}`,
    );
  }
});

test('pickArtwork matches censored titles with wildcards and rejects loose masks', () => {
  const wanted = track({ title: 'Rich N*gga Sh*t (feat. Young Thug)', artist: '21 Savage' });
  assert.equal(
    pickArtwork(
      { results: [result({ trackName: 'Rich Nigga Shit (feat. Young Thug)', artistName: '21 Savage' })] },
      wanted,
    ),
    ITUNES_COVER,
  );

  const uncensored = track({ title: 'Rich Nigga Shit', artist: '21 Savage' });
  assert.equal(
    pickArtwork(
      { results: [result({ trackName: 'Rich N*gga Sh*t', artistName: '21 Savage' })] },
      uncensored,
    ),
    ITUNES_COVER,
  );

  // A short mask like S*** must not match arbitrary same-artist songs.
  assert.equal(
    pickArtwork(
      { results: [result({ trackName: 'Stay', artistName: 'Artist' })] },
      track({ title: 'S***', artist: 'Artist' }),
    ),
    '',
  );
  assert.equal(
    pickArtwork(
      { results: [result({ trackName: 'S***', artistName: 'Artist' })] },
      track({ title: 'S***', artist: 'Artist' }),
    ),
    ITUNES_COVER,
  );
});

test('pickArtwork prefers an exact title and falls back to version-stripped titles', () => {
  const exactLater = {
    results: [
      result({
        trackName: 'Blinding Lights (Sped Up)',
        artworkUrl100: 'https://is1-ssl.mzstatic.com/image/thumb/sped/100x100bb.jpg',
      }),
      result({
        trackName: 'Blinding Lights',
        artworkUrl100: 'https://is1-ssl.mzstatic.com/image/thumb/exact/100x100bb.jpg',
      }),
    ],
  };
  assert.equal(
    pickArtwork(exactLater, track()),
    'https://is1-ssl.mzstatic.com/image/thumb/exact/600x600bb.jpg',
  );

  const versions = [
    'Blinding Lights (Sped Up)',
    'Blinding Lights - Slowed',
    'Blinding Lights (From Barbie The Album)',
    'Blinding Lights (Acoustic)',
    'Blinding Lights (Instrumental)',
    'Blinding Lights - Remix',
  ];
  for (const title of versions) {
    assert.equal(
      pickArtwork(
        { results: [result({ trackName: 'Blinding Lights', artistName: 'The Weeknd' })] },
        track({ title, artist: 'The Weeknd' }),
      ),
      ITUNES_COVER,
      title,
    );
  }

  // A candidate's version tag is also ignored when there is no exact result.
  assert.equal(
    pickArtwork(
      {
        results: [
          result({
            trackName: 'Blinding Lights (Sped Up)',
            artworkUrl100: 'https://is1-ssl.mzstatic.com/image/thumb/sped/100x100bb.jpg',
          }),
        ],
      },
      track(),
    ),
    'https://is1-ssl.mzstatic.com/image/thumb/sped/600x600bb.jpg',
  );

  // "with" inside an ordinary title is meaningful, not a feature suffix.
  assert.equal(
    pickArtwork(
      { results: [result({ trackName: 'Die', artistName: 'Lady Gaga' })] },
      track({ title: 'Die With A Smile', artist: 'Lady Gaga' }),
    ),
    '',
  );
  assert.equal(
    pickArtwork(
      { results: [result({ trackName: 'Die With A Smile', artistName: 'Lady Gaga & Bruno Mars' })] },
      track({ title: 'Die With A Smile', artist: 'Lady Gaga' }),
    ),
    ITUNES_COVER,
  );
});

test('pickArtwork ignores malformed results and unsafe artwork URLs', () => {
  for (const body of [null, 'text', 42, [], {}, { results: 'nope' }]) {
    assert.equal(pickArtwork(body, track()), '');
  }
  assert.equal(pickArtwork({ results: [null, 7, { trackName: 1 }] }, track()), '');
  assert.equal(pickArtwork({ results: [result({ artworkUrl100: 'http://insecure.test/a/100x100bb.jpg' })] }, track()), '');
  assert.equal(
    pickArtwork(
      {
        results: [
          result({
            artworkUrl100: '',
            artworkUrl60: 'http://insecure.test/a/60x60bb.jpg',
          }),
        ],
      },
      track(),
    ),
    '',
  );
  assert.equal(pickArtwork({ results: [result({ artworkUrl100: '' })] }, track()), '');
  assert.equal(pickArtwork({ results: [result()] }, track({ title: '', artist: '' })), '');
});

test('lookupArtwork uses Deezer first with a User-Agent and returns its cover', async () => {
  const { fetchImpl, calls } = makeFetchSpy(() => jsonResponse({ data: [deezerResult()] }));
  assert.equal(await lookupArtwork(track(), fetchImpl), DEEZER_COVER);
  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.url.origin, 'https://api.deezer.com');
  assert.equal(calls[0]!.url.pathname, '/search');
  assert.equal(calls[0]!.url.searchParams.get('q'), 'Blinding Lights The Weeknd');
  assert.equal(calls[0]!.url.searchParams.get('limit'), '25');
  assert.equal(headerValue(calls[0]!.init, 'Accept'), 'application/json');
  assert.match(
    headerValue(calls[0]!.init, 'User-Agent') ?? '',
    /^Lilt\/.+ \(https:\/\/github\.com\/ady-exe\/lilt\)$/,
  );
  assert.ok(calls[0]!.init?.signal);
});

test('lookupArtwork falls back to iTunes when Deezer has no match or fails', async () => {
  let deezerFails = false;
  const { fetchImpl, calls } = makeFetchSpy((url) => {
    if (url.origin === 'https://api.deezer.com') {
      if (deezerFails) throw new TypeError('offline');
      return jsonResponse({ data: [] });
    }
    if (url.origin === 'https://itunes.apple.com') return jsonResponse({ results: [result()] });
    throw new Error(`Unexpected request: ${url.href}`);
  });

  assert.equal(await lookupArtwork(track(), fetchImpl), ITUNES_COVER);
  assert.equal(calls.length, 2);
  assert.equal(calls[0]!.url.origin, 'https://api.deezer.com');
  assert.equal(calls[1]!.url.origin, 'https://itunes.apple.com');
  assert.equal(calls[1]!.url.pathname, '/search');
  assert.equal(calls[1]!.url.searchParams.get('term'), 'Blinding Lights The Weeknd');

  calls.length = 0;
  deezerFails = true;
  assert.equal(await lookupArtwork(track(), fetchImpl), ITUNES_COVER);
  assert.equal(calls.length, 2);
});

test('lookupArtwork rejects a no-match or hit when a provider failed, but resolves an all-clean miss', async () => {
  let mode: 'deezer-http' | 'itunes-http' | 'both-empty' | 'deezer-api-error' = 'deezer-http';
  const { fetchImpl, calls } = makeFetchSpy((url) => {
    if (url.origin === 'https://api.deezer.com') {
      if (mode === 'deezer-http') return jsonResponse({}, 503);
      if (mode === 'deezer-api-error') return jsonResponse({ error: { code: 4, message: 'Quota limit' } });
      return jsonResponse({ data: [] });
    }
    if (url.origin === 'https://itunes.apple.com') {
      if (mode === 'itunes-http') return jsonResponse({}, 503);
      return jsonResponse({ results: [] });
    }
    throw new Error(`Unexpected request: ${url.href}`);
  });

  await assert.rejects(lookupArtwork(track(), fetchImpl), /Deezer.*HTTP 503/);
  assert.equal(calls.length, 2, 'tries both providers even when the first one fails');

  calls.length = 0;
  mode = 'itunes-http';
  await assert.rejects(lookupArtwork(track(), fetchImpl), /iTunes.*HTTP 503/);
  assert.equal(calls.length, 2);

  calls.length = 0;
  mode = 'deezer-api-error';
  await assert.rejects(lookupArtwork(track(), fetchImpl), /Deezer.*API error/);
  assert.equal(calls.length, 2);

  calls.length = 0;
  mode = 'both-empty';
  assert.equal(await lookupArtwork(track(), fetchImpl), '');
  assert.equal(calls.length, 2);
});

test('lookupArtwork reports network, HTTP and malformed response failures', async () => {
  let mode: 'ok' | 'throw' | 'http' | 'bad-json' = 'ok';
  const { fetchImpl, calls } = makeFetchSpy((url) => {
    if (mode === 'throw') throw new TypeError('offline');
    if (mode === 'http') return jsonResponse({ error: 'busy' }, 503);
    if (mode === 'bad-json') return new Response('<html>', { status: 200 });
    if (url.origin === 'https://api.deezer.com') return jsonResponse({ data: [] });
    return jsonResponse({ results: [result()] });
  });

  assert.equal(await lookupArtwork(track(), fetchImpl), ITUNES_COVER);
  assert.equal(calls.length, 2);

  calls.length = 0;
  mode = 'throw';
  await assert.rejects(lookupArtwork(track(), fetchImpl), /Could not reach the cover art lookup/);
  assert.equal(calls.length, 2);

  calls.length = 0;
  mode = 'http';
  await assert.rejects(lookupArtwork(track(), fetchImpl), /returned HTTP 503/);
  assert.equal(calls.length, 2);

  calls.length = 0;
  mode = 'bad-json';
  await assert.rejects(lookupArtwork(track(), fetchImpl), /could not read/);
  assert.equal(calls.length, 2);
});

test('ArtworkService caches hits and misses but retries after a failure', async () => {
  let calls = 0;
  let fail = true;
  const failures: string[] = [];
  const { fetchImpl } = makeFetchSpy((url) => {
    calls++;
    if (fail) return new Response(null, { status: 500 });
    if (url.origin === 'https://api.deezer.com') {
      const q = url.searchParams.get('q') ?? '';
      if (q.includes('Missing')) return jsonResponse({ data: [] });
      return jsonResponse({ data: [deezerResult()] });
    }
    if (url.origin === 'https://itunes.apple.com') return jsonResponse({ results: [] });
    throw new Error(`Unexpected request: ${url.href}`);
  });

  const service = new ArtworkService(fetchImpl, 100, (failedTrack, error) => {
    failures.push(`${failedTrack.title}: ${error instanceof Error ? error.message : String(error)}`);
  });
  assert.equal(await service.get(track()), '', 'a failure is treated as no art');
  assert.equal(calls, 2, 'both providers were tried');
  assert.equal(failures.length, 1);
  assert.match(failures[0] ?? '', /Deezer.*HTTP 500/);

  fail = false;
  const [first, second] = await Promise.all([service.get(track()), service.get(track())]);
  assert.equal(first, DEEZER_COVER);
  assert.equal(second, first);
  assert.equal(calls, 3, 'concurrent lookups share one request');

  assert.equal(await service.get(track()), first);
  assert.equal(calls, 3, 'the found artwork is cached');

  const miss = track({ id: 'smtc:Other|Missing', title: 'Missing', artist: 'Nobody' });
  assert.equal(await service.get(miss), '');
  assert.equal(await service.get(miss), '');
  assert.equal(calls, 5, 'a clean miss is cached too');

  assert.equal(await service.get(track({ artworkUrl: 'https://img.test/given.jpg' })), 'https://img.test/given.jpg');
  assert.equal(await service.get(track({ kind: 'episode' })), '');
  assert.equal(calls, 5, 'given artwork and non-tracks need no lookup');
});
