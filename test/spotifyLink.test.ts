import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BINIMUM_API_BASE,
  SPOTIFY_TRACK_URL_BASE,
  SpotifyLinkService,
  isSpotifyTrackUrl,
  lookupSpotifyTrackUrl,
  pickDeezerTrack,
  pickSpotifyTrackId,
  spotifyTrackUrl,
} from '../src/spotifyLink.ts';
import type { Track } from '../src/types.ts';
import { headerValue, jsonResponse, makeFetchSpy } from './helpers.ts';

const SPOTIFY_ID = '0VjIjW4GlUZAMYd2vXMi3b';
const SPOTIFY_URL = `${SPOTIFY_TRACK_URL_BASE}${SPOTIFY_ID}`;
const ISRC = 'USUG11904206';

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

function deezerResult(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 908604612,
    title: 'Blinding Lights',
    artist: { name: 'The Weeknd' },
    isrc: ISRC,
    duration: 200,
    ...overrides,
  };
}

test('spotifyTrackUrl only accepts a 22-character Spotify track ID', () => {
  assert.equal(isSpotifyTrackUrl(SPOTIFY_URL), true);
  assert.equal(spotifyTrackUrl(SPOTIFY_ID), SPOTIFY_URL);
  assert.equal(spotifyTrackUrl('short'), '');
  assert.equal(spotifyTrackUrl(`${SPOTIFY_ID}x`), '');
  assert.equal(isSpotifyTrackUrl(`http://open.spotify.com/track/${SPOTIFY_ID}`), false);
  assert.equal(isSpotifyTrackUrl(`https://open.spotify.com/track/${SPOTIFY_ID}?si=abc`), false);
  assert.equal(isSpotifyTrackUrl('https://open.spotify.com/search/Blinding%20Lights'), false);
});

test('pickDeezerTrack requires a confident title and artist match and keeps the ISRC and ID', () => {
  assert.deepEqual(pickDeezerTrack({ data: [deezerResult()] }, track()), { isrc: ISRC, deezerId: '908604612' });

  // The artist has to match, including the difference between "A" and "Ariana".
  assert.equal(pickDeezerTrack({ data: [deezerResult({ artist: { name: 'Someone Else' } })] }, track()), null);
  assert.equal(
    pickDeezerTrack({ data: [deezerResult({ artist: { name: 'Ariana Grande' } })] }, track({ artist: 'A' })),
    null,
  );
  assert.equal(pickDeezerTrack({ data: [deezerResult({ title: 'Another Song' })] }, track()), null);

  // A collaboration listed under either primary artist matches.
  assert.deepEqual(
    pickDeezerTrack({ data: [deezerResult({ artist: { name: 'The Weeknd & ROSALÍA' } })] }, track()),
    { isrc: ISRC, deezerId: '908604612' },
  );
  assert.deepEqual(
    pickDeezerTrack(
      { data: [deezerResult({ artist: { name: 'ROSALÍA & The Weeknd' } })] },
      track({ artist: 'ROSALÍA' }),
    ),
    { isrc: ISRC, deezerId: '908604612' },
  );

  // Missing or unsafe identifiers cannot resolve any further.
  assert.equal(pickDeezerTrack({ data: [deezerResult({ isrc: '', id: undefined })] }, track()), null);
  assert.deepEqual(pickDeezerTrack({ data: [deezerResult({ id: undefined })] }, track()), {
    isrc: ISRC,
    deezerId: '',
  });
  assert.deepEqual(pickDeezerTrack({ data: [deezerResult({ isrc: '' })] }, track()), {
    isrc: '',
    deezerId: '908604612',
  });

  for (const body of [null, 'text', 42, [], {}, { data: 'nope' }]) {
    assert.equal(pickDeezerTrack(body, track()), null);
  }
  assert.equal(pickDeezerTrack({ data: [null, 7, { title: 1 }, deezerResult({ artist: null })] }, track()), null);
});

test('pickDeezerTrack prefers an exact title, then the closest duration', () => {
  const versionAndCorrect = deezerResult({
    title: 'Blinding Lights (Remix)',
    id: 1,
    isrc: 'VERSION',
    duration: 200,
  });
  const exactButWrongLength = deezerResult({ title: 'Blinding Lights', id: 2, isrc: 'EXACT', duration: 260 });
  assert.deepEqual(pickDeezerTrack({ data: [versionAndCorrect, exactButWrongLength] }, track()), {
    isrc: 'EXACT',
    deezerId: '2',
  });

  const farExact = deezerResult({ id: 3, isrc: 'FAR', duration: 230 });
  const closeExact = deezerResult({ id: 4, isrc: 'CLOSE', duration: 199 });
  assert.deepEqual(pickDeezerTrack({ data: [farExact, closeExact] }, track()), {
    isrc: 'CLOSE',
    deezerId: '4',
  });

  // A version-stripped title still works when it is the only confident match.
  assert.deepEqual(
    pickDeezerTrack({ data: [deezerResult({ title: 'Blinding Lights (Remastered 2011)' })] }, track()),
    { isrc: ISRC, deezerId: '908604612' },
  );

  // A censored title matches the uncensored spelling.
  assert.deepEqual(
    pickDeezerTrack(
      { data: [deezerResult({ title: 'Rich N*gga Sh*t', artist: { name: 'The Weeknd' } })] },
      track({ title: 'Rich Nigga Shit' }),
    ),
    { isrc: ISRC, deezerId: '908604612' },
  );
});

test('pickSpotifyTrackId only accepts a valid Spotify track ID from BiniLink', () => {
  assert.equal(pickSpotifyTrackId({ spotify: SPOTIFY_ID }), SPOTIFY_ID);
  assert.equal(pickSpotifyTrackId({ spotify: ` ${SPOTIFY_ID} ` }), SPOTIFY_ID);
  assert.equal(pickSpotifyTrackId({ spotify: 'short' }), '');
  assert.equal(pickSpotifyTrackId({ spotify: null }), '');
  assert.equal(pickSpotifyTrackId({}), '');
  for (const body of [null, 'text', 42, []]) assert.equal(pickSpotifyTrackId(body), '');
});

test('lookupSpotifyTrackUrl matches the song on Deezer and resolves its Spotify page by ISRC', async () => {
  const { fetchImpl, calls } = makeFetchSpy((url) => {
    if (url.origin === 'https://api.deezer.com') {
      return jsonResponse({
        data: [
          deezerResult({ title: 'Blinding Lights (Remix)', artist: { name: 'Someone Else' } }),
          deezerResult({ id: 77, isrc: ISRC }),
        ],
      });
    }
    if (url.origin === 'https://link.binimum.org' && url.pathname === `/api/v1/isrc/${ISRC}`) {
      return jsonResponse({ isrc: ISRC, spotify: SPOTIFY_ID });
    }
    throw new Error(`Unexpected request: ${url.href}`);
  });

  assert.equal(await lookupSpotifyTrackUrl(track(), fetchImpl), SPOTIFY_URL);
  assert.equal(calls.length, 2);
  const deezer = calls[0]?.url;
  assert.equal(deezer?.origin, 'https://api.deezer.com');
  assert.equal(deezer?.searchParams.get('q'), 'Blinding Lights The Weeknd');
  assert.equal(deezer?.searchParams.get('limit'), '25');
  assert.equal(calls[1]?.url.href, `${BINIMUM_API_BASE}/isrc/${ISRC}`);
  for (const call of calls) {
    assert.equal(headerValue(call.init, 'Accept'), 'application/json');
    assert.match(headerValue(call.init, 'User-Agent') ?? '', /^Lilt\//);
    assert.ok(call.init?.signal, 'requests time out');
  }
});

test('lookupSpotifyTrackUrl does not contact anything for known Spotify pages or non-tracks', async () => {
  const { fetchImpl, calls } = makeFetchSpy(() => {
    throw new Error('should not be called');
  });
  assert.equal(await lookupSpotifyTrackUrl(track({ url: SPOTIFY_URL }), fetchImpl), SPOTIFY_URL);
  assert.equal(await lookupSpotifyTrackUrl(track({ kind: 'episode' }), fetchImpl), '');
  assert.equal(calls.length, 0);
});

test('lookupSpotifyTrackUrl returns nothing on a clean Deezer miss', async () => {
  const { fetchImpl, calls } = makeFetchSpy((url) => {
    assert.equal(url.origin, 'https://api.deezer.com');
    return jsonResponse({ data: [deezerResult({ artist: { name: 'Someone Else' } })] });
  });
  assert.equal(await lookupSpotifyTrackUrl(track(), fetchImpl), '');
  assert.equal(calls.length, 1, 'BiniLink is not asked when no Deezer result matches');
});

test('lookupSpotifyTrackUrl falls back to the Deezer ID when the ISRC lookup has no answer', async () => {
  const requests: string[] = [];
  const { fetchImpl } = makeFetchSpy((url) => {
    requests.push(url.href);
    if (url.origin === 'https://api.deezer.com') return jsonResponse({ data: [deezerResult({ id: 908604612 })] });
    if (url.pathname === `/api/v1/isrc/${ISRC}`) return new Response(null, { status: 404 });
    if (url.pathname === '/api/v1/resolve/deezer/908604612') {
      return jsonResponse({ spotify: SPOTIFY_ID, isrc: ISRC });
    }
    throw new Error(`Unexpected request: ${url.href}`);
  });
  assert.equal(await lookupSpotifyTrackUrl(track(), fetchImpl), SPOTIFY_URL);
  assert.deepEqual(
    requests.slice(1).map((href) => new URL(href).pathname),
    [`/api/v1/isrc/${ISRC}`, '/api/v1/resolve/deezer/908604612'],
  );
});

test('lookupSpotifyTrackUrl falls back to the Deezer ID when the ISRC request fails', async () => {
  const { fetchImpl, calls } = makeFetchSpy((url) => {
    if (url.origin === 'https://api.deezer.com') return jsonResponse({ data: [deezerResult()] });
    if (url.pathname.startsWith('/api/v1/isrc/')) return jsonResponse({ error: 'boom' }, 500);
    if (url.pathname === '/api/v1/resolve/deezer/908604612') return jsonResponse({ spotify: SPOTIFY_ID });
    throw new Error(`Unexpected request: ${url.href}`);
  });
  assert.equal(await lookupSpotifyTrackUrl(track(), fetchImpl), SPOTIFY_URL);
  assert.equal(calls.length, 3);
});

test('lookupSpotifyTrackUrl skips the ISRC call when Deezer has no ISRC', async () => {
  const { fetchImpl, calls } = makeFetchSpy((url) => {
    if (url.origin === 'https://api.deezer.com') {
      return jsonResponse({ data: [deezerResult({ isrc: '', id: 42 })] });
    }
    if (url.pathname === '/api/v1/resolve/deezer/42') return jsonResponse({ spotify: SPOTIFY_ID });
    throw new Error(`Unexpected request: ${url.href}`);
  });
  assert.equal(await lookupSpotifyTrackUrl(track(), fetchImpl), SPOTIFY_URL);
  assert.equal(calls.length, 2);
  assert.equal(calls[1]?.url.pathname, '/api/v1/resolve/deezer/42');
});

test('lookupSpotifyTrackUrl treats a clean BiniLink miss as not found', async () => {
  const { fetchImpl } = makeFetchSpy((url) => {
    if (url.origin === 'https://api.deezer.com') return jsonResponse({ data: [deezerResult()] });
    if (url.pathname.startsWith('/api/v1/')) return new Response(null, { status: 404 });
    throw new Error(`Unexpected request: ${url.href}`);
  });
  assert.equal(await lookupSpotifyTrackUrl(track(), fetchImpl), '');
});

test('lookupSpotifyTrackUrl rejects when a lookup fails so the miss is not remembered', async () => {
  const failing = (handler: (url: URL) => Response) => {
    const { fetchImpl } = makeFetchSpy(handler);
    return (input: Track = track()) => lookupSpotifyTrackUrl(input, fetchImpl);
  };

  await assert.rejects(
    failing((url) => {
      assert.equal(url.origin, 'https://api.deezer.com');
      return jsonResponse({}, 503);
    })(),
    /Deezer returned HTTP 503/,
  );
  await assert.rejects(
    failing((url) => {
      if (url.origin === 'https://api.deezer.com') return jsonResponse({ error: { message: 'quota' } });
      throw new Error('unexpected');
    })(),
    /Deezer returned an API error/,
  );
  await assert.rejects(
    failing(() => {
      throw new TypeError('network down');
    })(),
    /Could not reach Deezer/,
  );
  await assert.rejects(
    failing(() => new Response('not json', { status: 200 }))(),
    /could not read/,
  );

  const deezer = (url: URL) => {
    if (url.origin === 'https://api.deezer.com') return jsonResponse({ data: [deezerResult()] });
    return jsonResponse({ error: 'bad gateway' }, 502);
  };
  await assert.rejects(failing(deezer)(), /BiniLink returned HTTP 502/);

  const noSpotify = (url: URL) => {
    if (url.origin === 'https://api.deezer.com') return jsonResponse({ data: [deezerResult()] });
    if (url.pathname === `/api/v1/isrc/${ISRC}`) return jsonResponse({ isrc: ISRC });
    if (url.pathname === '/api/v1/resolve/deezer/908604612') return jsonResponse({ isrc: ISRC });
    throw new Error('unexpected');
  };
  assert.equal(await failing(noSpotify)(), '', 'no Spotify ID in either answer is a clean miss');

  const noSpotifyThenError = (url: URL) => {
    if (url.origin === 'https://api.deezer.com') return jsonResponse({ data: [deezerResult()] });
    if (url.pathname === `/api/v1/isrc/${ISRC}`) return jsonResponse({ isrc: ISRC });
    return jsonResponse({ error: 'offline' }, 500);
  };
  await assert.rejects(failing(noSpotifyThenError)(), /BiniLink returned HTTP 500/);

  const isrcOnly = (url: URL) => {
    if (url.origin === 'https://api.deezer.com') return jsonResponse({ data: [deezerResult({ id: undefined })] });
    return jsonResponse({ error: 'offline' }, 500);
  };
  await assert.rejects(failing(isrcOnly)(), /BiniLink returned HTTP 500/);

  const network = (url: URL) => {
    if (url.origin === 'https://api.deezer.com') return jsonResponse({ data: [deezerResult()] });
    throw new TypeError('network down');
  };
  await assert.rejects(failing(network)(), /Could not reach BiniLink/);

  const garbage = (url: URL) => {
    if (url.origin === 'https://api.deezer.com') return jsonResponse({ data: [deezerResult()] });
    return new Response('<html>', { status: 200 });
  };
  await assert.rejects(failing(garbage)(), /could not read/);
});

test('SpotifyLinkService remembers hits and misses and shares in-flight lookups', async () => {
  const lookups: string[] = [];
  const gates: Array<() => void> = [];
  const { fetchImpl } = makeFetchSpy((url) => {
    lookups.push(url.href);
    if (url.origin === 'https://api.deezer.com') {
      return new Promise<Response>((resolve) => {
        gates.push(() => resolve(jsonResponse({ data: [deezerResult({ isrc: 'MISSING-1' })] })));
      });
    }
    if (url.pathname === '/api/v1/isrc/MISSING-1') return new Response(null, { status: 404 });
    if (url.pathname === '/api/v1/resolve/deezer/908604612') return new Response(null, { status: 404 });
    throw new Error(`Unexpected request: ${url.href}`);
  });

  const service = new SpotifyLinkService(fetchImpl);
  const song = track();
  const first = service.get(song);
  const second = service.get(song);
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(lookups.length, 1, 'the second call shares the in-flight lookup');
  for (const open of gates) open();
  assert.deepEqual(await Promise.all([first, second]), ['', '']);

  // The clean miss is remembered: asking again does not touch the network.
  assert.equal(await service.get(song), '');
  assert.equal(lookups.length, 3, 'one Deezer search plus both BiniLink attempts were made once');

  // A known Spotify page is returned without any lookup at all.
  assert.equal(await service.get(track({ url: SPOTIFY_URL })), SPOTIFY_URL);
  assert.equal(lookups.length, 3);
});

test('SpotifyLinkService does not remember failures and reports them once per lookup', async () => {
  let searches = 0;
  let broken = true;
  const failures: Array<{ track: Track; error: unknown }> = [];
  const { fetchImpl } = makeFetchSpy((url) => {
    if (url.origin === 'https://api.deezer.com') {
      searches++;
      if (broken) return jsonResponse({}, 503);
      return jsonResponse({ data: [deezerResult()] });
    }
    if (url.pathname === `/api/v1/isrc/${ISRC}`) return jsonResponse({ spotify: SPOTIFY_ID });
    throw new Error(`Unexpected request: ${url.href}`);
  });

  const service = new SpotifyLinkService(fetchImpl, 100, (song, error) => {
    failures.push({ track: song, error });
  });
  const song = track();
  assert.equal(await service.get(song), '');
  assert.equal(failures.length, 1);
  assert.equal(failures[0]?.track, song);
  assert.match(String(failures[0]?.error), /HTTP 503/);
  assert.equal(searches, 1);

  // A later lookup tries again rather than keeping the failure cached.
  broken = false;
  assert.equal(await service.get(song), SPOTIFY_URL, 'a later lookup retries after the failure');
  assert.equal(searches, 2);
  assert.equal(failures.length, 1, 'the successful lookup reports nothing');

  // The hit is now cached.
  assert.equal(await service.get(song), SPOTIFY_URL);
  assert.equal(searches, 2);

  // A throwing failure handler cannot break the lookup.
  let calls = 0;
  const brokenHandler = new SpotifyLinkService(
    async () => new Response(null, { status: 503 }),
    100,
    () => {
      calls++;
      throw new Error('diagnostics failed');
    },
  );
  assert.equal(await brokenHandler.get(track({ title: 'Other' })), '');
  assert.equal(calls, 1);
});
