import assert from 'node:assert/strict';
import test from 'node:test';
import { silentLog } from '../src/log.ts';
import { SpotifyAuthError } from '../src/spotify/auth.ts';
import { CURRENTLY_PLAYING_URL, SpotifyPlayer, parseCurrentlyPlaying, positionAt } from '../src/spotify/player.ts';
import { trackKey } from '../src/track.ts';
import type { PlaybackSnapshot, PlayerUpdate, SpotifyStatus, Track } from '../src/types.ts';
import { headerValue, jsonResponse, makeFetchSpy, sleep, waitFor } from './helpers.ts';

function trackBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    is_playing: true,
    progress_ms: 5000,
    currently_playing_type: 'track',
    item: {
      type: 'track',
      id: 'track-1',
      name: 'Test Song',
      duration_ms: 200_000,
      is_local: false,
      artists: [{ name: 'First Artist' }, { name: 'Second Artist' }],
      album: {
        name: 'Test Album',
        images: [
          { url: 'https://img.test/small.jpg', width: 300 },
          { url: 'https://img.test/large.jpg', width: 640 },
        ],
      },
      external_urls: { spotify: 'https://open.spotify.com/track/track-1' },
    },
    ...overrides,
  };
}

function testTrack(overrides: Partial<Track> = {}): Track {
  return {
    id: 'track-1',
    kind: 'track',
    title: 'Test Song',
    artist: 'Test Artist',
    album: 'Test Album',
    artworkUrl: 'https://img.test/large.jpg',
    url: 'https://open.spotify.com/track/track-1',
    durationMs: 200_000,
    isLocal: false,
    ...overrides,
  };
}

test('positionAt extrapolates while playing and stays put while paused', () => {
  const snapshot: PlaybackSnapshot = { track: testTrack({ durationMs: 10_000 }), isPlaying: true, progressMs: 5000, measuredAt: 1000 };
  assert.equal(positionAt(snapshot, 2500), 6500);
  assert.equal(positionAt(snapshot, 500), 5000, 'never goes backwards if the clock value is older');
  assert.equal(positionAt(snapshot, 99_000), 10_000, 'never passes the end of the track');
  assert.equal(positionAt({ ...snapshot, isPlaying: false }, 99_000), 5000);
  assert.equal(positionAt({ ...snapshot, progressMs: -10 }, 1000), 0);
});

test('parseCurrentlyPlaying reads a full track', () => {
  const update = parseCurrentlyPlaying(trackBody(), 1234);
  assert.equal(update.kind, 'track');
  if (update.kind !== 'track') return;

  assert.deepEqual(update.snapshot, {
    track: {
      id: 'track-1',
      kind: 'track',
      title: 'Test Song',
      artist: 'First Artist, Second Artist',
      album: 'Test Album',
      artworkUrl: 'https://img.test/large.jpg',
      url: 'https://open.spotify.com/track/track-1',
      durationMs: 200_000,
      isLocal: false,
    },
    isPlaying: true,
    progressMs: 5000,
    measuredAt: 1234,
  });
});

test('parseCurrentlyPlaying handles podcasts', () => {
  const update = parseCurrentlyPlaying(
    {
      is_playing: false,
      progress_ms: 120_000,
      currently_playing_type: 'episode',
      item: {
        type: 'episode',
        id: 'ep-1',
        name: 'An Episode',
        duration_ms: 300_000,
        show: { name: 'A Show', publisher: 'A Publisher', images: [{ url: 'https://img.test/show.jpg', width: 640 }] },
        images: [{ url: 'https://img.test/episode.jpg', width: 300 }],
        external_urls: { spotify: 'https://open.spotify.com/episode/ep-1' },
      },
    },
    77,
  );

  assert.equal(update.kind, 'track');
  if (update.kind !== 'track') return;
  assert.equal(update.snapshot.track.kind, 'episode');
  assert.equal(update.snapshot.track.artist, 'A Publisher');
  assert.equal(update.snapshot.track.album, 'A Show');
  assert.equal(update.snapshot.track.artworkUrl, 'https://img.test/episode.jpg');
  assert.equal(update.snapshot.isPlaying, false);
  assert.equal(update.snapshot.progressMs, 120_000);
});

test('parseCurrentlyPlaying spots ads, silence and clamping', () => {
  assert.deepEqual(parseCurrentlyPlaying({ currently_playing_type: 'ad' }, 1), { kind: 'ad' });
  assert.deepEqual(parseCurrentlyPlaying({ currently_playing_type: 'ad', item: null }, 1), { kind: 'ad' });
  assert.deepEqual(parseCurrentlyPlaying({ currently_playing_type: 'track', item: null }, 1), { kind: 'nothing' });
  assert.deepEqual(parseCurrentlyPlaying({}, 1), { kind: 'nothing' });
  assert.deepEqual(parseCurrentlyPlaying(null, 1), { kind: 'nothing' });
  assert.deepEqual(parseCurrentlyPlaying('nonsense', 1), { kind: 'nothing' });

  const over = parseCurrentlyPlaying(trackBody({ progress_ms: 999_999 }), 1);
  assert.equal(over.kind === 'track' ? over.snapshot.progressMs : -1, 200_000);

  const noExternal = parseCurrentlyPlaying(
    {
      is_playing: true,
      currently_playing_type: 'track',
      item: { id: 'abc', name: 'Song', duration_ms: 60_000, artists: [], album: {} },
    },
    1,
  );
  assert.equal(noExternal.kind, 'track');
  if (noExternal.kind !== 'track') return;
  assert.equal(noExternal.snapshot.track.artist, 'Unknown artist');
  assert.equal(noExternal.snapshot.track.url, 'https://open.spotify.com/track/abc');
  assert.equal(noExternal.snapshot.progressMs, 0);
});

test('trackKey changes with the song or its length', () => {
  assert.equal(trackKey(testTrack()), trackKey(testTrack()));
  assert.notEqual(trackKey(testTrack()), trackKey(testTrack({ durationMs: 199_999 })));
  assert.notEqual(trackKey(testTrack()), trackKey(testTrack({ kind: 'episode' })));
  assert.notEqual(trackKey(testTrack()), trackKey(testTrack({ id: 'other' })));
});

test('SpotifyPlayer refreshes the token once on 401 and reports the track', async () => {
  const tokenCalls: boolean[] = [];
  const authHeaders: string[] = [];
  const requestedUrls: string[] = [];
  let calls = 0;
  const { fetchImpl } = makeFetchSpy((url, init) => {
    requestedUrls.push(url.href);
    authHeaders.push(headerValue(init, 'Authorization') ?? '');
    calls++;
    return calls === 1 ? jsonResponse({ error: 'expired' }, 401) : jsonResponse(trackBody());
  });

  const updates: PlayerUpdate[] = [];
  const statuses: SpotifyStatus[] = [];
  const lost: SpotifyAuthError[] = [];
  const player = new SpotifyPlayer({
    getToken: async (force) => {
      tokenCalls.push(force);
      return force ? 'fresh-token' : 'stale-token';
    },
    onUpdate: (update) => updates.push(update),
    onStatus: (status) => statuses.push(status),
    onAuthLost: (error) => lost.push(error),
    fetchImpl,
    pollMs: 60_000,
    log: silentLog,
  });

  player.start();
  try {
    await waitFor(() => updates.length === 1, 'playback update');
  } finally {
    player.stop();
  }

  assert.deepEqual(tokenCalls, [false, true]);
  assert.deepEqual(authHeaders, ['Bearer stale-token', 'Bearer fresh-token']);
  assert.deepEqual(requestedUrls, [CURRENTLY_PLAYING_URL, CURRENTLY_PLAYING_URL]);
  assert.equal(updates[0]?.kind, 'track');
  if (updates[0]?.kind === 'track') {
    assert.equal(updates[0].snapshot.track.title, 'Test Song');
    assert.equal(updates[0].snapshot.progressMs, 5000);
  }
  assert.ok(statuses.some((status) => status.connected && status.error === null));
  assert.equal(lost.length, 0);
});

test('SpotifyPlayer reports an empty response as nothing playing', async () => {
  const { fetchImpl } = makeFetchSpy(() => new Response(null, { status: 204 }));
  const updates: PlayerUpdate[] = [];
  const player = new SpotifyPlayer({
    getToken: async () => 'token',
    onUpdate: (update) => updates.push(update),
    onStatus: () => {},
    onAuthLost: () => {},
    fetchImpl,
    pollMs: 60_000,
    log: silentLog,
  });

  player.start();
  try {
    await waitFor(() => updates.length === 1, 'empty playback update');
  } finally {
    player.stop();
  }
  assert.deepEqual(updates, [{ kind: 'nothing' }]);
});

test('SpotifyPlayer stops and reports when the Spotify session is no longer valid', async () => {
  let tokenAttempts = 0;
  const updates: PlayerUpdate[] = [];
  const lost: SpotifyAuthError[] = [];
  const { fetchImpl } = makeFetchSpy(() => jsonResponse(trackBody()));
  const player = new SpotifyPlayer({
    getToken: async () => {
      tokenAttempts++;
      throw new SpotifyAuthError('Session expired.', 'invalid_grant', true);
    },
    onUpdate: (update) => updates.push(update),
    onStatus: () => {},
    onAuthLost: (error) => lost.push(error),
    fetchImpl,
    pollMs: 20,
    log: silentLog,
  });

  player.start();
  await waitFor(() => lost.length === 1, 'auth loss callback');
  await sleep(80);
  player.stop();

  assert.equal(lost[0]?.needsReauth, true);
  assert.equal(updates.length, 0);
  assert.equal(tokenAttempts, 1, 'the poller should stop itself after losing auth');
});

test('SpotifyPlayer keeps going through a temporary network error', async () => {
  let calls = 0;
  const { fetchImpl } = makeFetchSpy(() => {
    calls++;
    if (calls === 1) throw new TypeError('offline');
    return jsonResponse(trackBody());
  });
  const updates: PlayerUpdate[] = [];
  const statuses: SpotifyStatus[] = [];
  const player = new SpotifyPlayer({
    getToken: async () => 'token',
    onUpdate: (update) => updates.push(update),
    onStatus: (status) => statuses.push(status),
    onAuthLost: () => {},
    fetchImpl,
    pollMs: 60_000,
    log: silentLog,
  });

  player.start();
  try {
    await waitFor(() => statuses.some((status) => !status.connected && status.error !== null), 'network error status');
  } finally {
    player.stop();
  }
  assert.match(statuses.find((status) => status.error)?.error ?? '', /Could not reach Spotify/);
  assert.equal(updates.length, 0);
});
