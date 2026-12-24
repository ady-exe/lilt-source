import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { silentLog } from '../src/log.ts';
import {
  SPOTIFY_AUTHORIZE_URL,
  SPOTIFY_SCOPES,
  SPOTIFY_TOKEN_URL,
  SpotifyAuth,
  SpotifyAuthError,
  createLogin,
  exchangeCode,
  pkceChallenge,
  refreshAccessToken,
} from '../src/spotify/auth.ts';
import { Store } from '../src/store.ts';
import { headerValue, jsonResponse, makeFetchSpy, makeTempDir, sleep } from './helpers.ts';

const REDIRECT = 'http://127.0.0.1:43820/callback';
const CLIENT_ID = '0123456789abcdef0123456789abcdef';

async function catchAuthError(promise: Promise<unknown>): Promise<SpotifyAuthError> {
  try {
    await promise;
  } catch (error) {
    assert.ok(error instanceof SpotifyAuthError, `expected SpotifyAuthError, got ${String(error)}`);
    return error;
  }
  assert.fail('expected the promise to reject');
}

function tokenBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    access_token: 'access-1',
    token_type: 'Bearer',
    expires_in: 3600,
    refresh_token: 'refresh-1',
    scope: SPOTIFY_SCOPES.join(' '),
    ...overrides,
  };
}

test('pkceChallenge matches the RFC 7636 example vector', () => {
  assert.equal(
    pkceChallenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'),
    'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
  );
});

test('createLogin builds a PKCE authorization URL with a fresh state and verifier', () => {
  const first = createLogin(CLIENT_ID, REDIRECT);
  const url = new URL(first.url);

  assert.equal(`${url.origin}${url.pathname}`, SPOTIFY_AUTHORIZE_URL);
  assert.equal(url.searchParams.get('client_id'), CLIENT_ID);
  assert.equal(url.searchParams.get('response_type'), 'code');
  assert.equal(url.searchParams.get('redirect_uri'), REDIRECT);
  assert.equal(url.searchParams.get('state'), first.state);
  assert.equal(url.searchParams.get('scope'), SPOTIFY_SCOPES.join(' '));
  assert.equal(url.searchParams.get('scope'), 'user-read-currently-playing user-read-playback-state');
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(url.searchParams.get('code_challenge'), pkceChallenge(first.verifier));
  assert.ok(first.verifier.length >= 43 && first.verifier.length <= 128);
  assert.ok(first.state.length >= 20);

  const second = createLogin(CLIENT_ID, REDIRECT);
  assert.notEqual(second.state, first.state);
  assert.notEqual(second.verifier, first.verifier);
});

test('exchangeCode posts the authorization code with its verifier', async () => {
  const { fetchImpl, calls } = makeFetchSpy(() => jsonResponse(tokenBody()));
  const before = Date.now();
  const tokens = await exchangeCode(CLIENT_ID, 'the-code', 'the-verifier', REDIRECT, fetchImpl);

  assert.equal(calls.length, 1);
  const call = calls[0]!;
  assert.equal(call.url.href, SPOTIFY_TOKEN_URL);
  assert.equal(call.init?.method, 'POST');
  assert.equal(headerValue(call.init, 'Content-Type'), 'application/x-www-form-urlencoded');
  const body = new URLSearchParams(String(call.init?.body));
  assert.equal(body.get('grant_type'), 'authorization_code');
  assert.equal(body.get('code'), 'the-code');
  assert.equal(body.get('code_verifier'), 'the-verifier');
  assert.equal(body.get('redirect_uri'), REDIRECT);
  assert.equal(body.get('client_id'), CLIENT_ID);

  assert.equal(tokens.accessToken, 'access-1');
  assert.equal(tokens.refreshToken, 'refresh-1');
  assert.equal(tokens.scope, SPOTIFY_SCOPES.join(' '));
  assert.ok(tokens.expiresAt >= before + 3600 * 1000 - 1000);
  assert.ok(tokens.expiresAt <= Date.now() + 3600 * 1000 + 1000);
});

test('exchangeCode reports token endpoint errors clearly', async () => {
  const invalidGrant = makeFetchSpy(() =>
    jsonResponse({ error: 'invalid_grant', error_description: 'Invalid authorization code' }, 400),
  );
  const grantError = await catchAuthError(
    exchangeCode(CLIENT_ID, 'bad', 'verifier', REDIRECT, invalidGrant.fetchImpl),
  );
  assert.equal(grantError.code, 'invalid_grant');
  assert.equal(grantError.needsReauth, false);
  assert.match(grantError.message, /did not accept the sign-in code/);

  const badClient = makeFetchSpy(() => jsonResponse({ error: 'invalid_client' }, 400));
  const clientError = await catchAuthError(exchangeCode(CLIENT_ID, 'code', 'verifier', REDIRECT, badClient.fetchImpl));
  assert.equal(clientError.code, 'invalid_client');
  assert.match(clientError.message, /rejected the Client ID/);

  const offline = makeFetchSpy(() => {
    throw new TypeError('fetch failed');
  });
  const networkError = await catchAuthError(exchangeCode(CLIENT_ID, 'code', 'verifier', REDIRECT, offline.fetchImpl));
  assert.equal(networkError.code, 'network');
  assert.match(networkError.message, /Could not reach Spotify/);

  const noAccess = makeFetchSpy(() => jsonResponse({ token_type: 'Bearer', expires_in: 3600 }, 200));
  const badResponse = await catchAuthError(exchangeCode(CLIENT_ID, 'code', 'verifier', REDIRECT, noAccess.fetchImpl));
  assert.equal(badResponse.code, 'bad_response');

  const noRefresh = makeFetchSpy(() => jsonResponse(tokenBody({ refresh_token: undefined }), 200));
  const missingRefresh = await catchAuthError(exchangeCode(CLIENT_ID, 'code', 'verifier', REDIRECT, noRefresh.fetchImpl));
  assert.match(missingRefresh.message, /did not return a refresh token/);
});

test('refreshAccessToken keeps or rotates the refresh token', async () => {
  const kept = makeFetchSpy(() => jsonResponse({ access_token: 'new-access', expires_in: 1800 }));
  const first = await refreshAccessToken(CLIENT_ID, 'old-refresh', kept.fetchImpl);
  const body = new URLSearchParams(String(kept.calls[0]!.init?.body));
  assert.equal(body.get('grant_type'), 'refresh_token');
  assert.equal(body.get('refresh_token'), 'old-refresh');
  assert.equal(body.get('client_id'), CLIENT_ID);
  assert.equal(first.accessToken, 'new-access');
  assert.equal(first.refreshToken, 'old-refresh');

  const rotated = makeFetchSpy(() => jsonResponse({ access_token: 'newer', refresh_token: 'new-refresh', expires_in: 1800 }));
  const second = await refreshAccessToken(CLIENT_ID, 'old-refresh', rotated.fetchImpl);
  assert.equal(second.refreshToken, 'new-refresh');
});

test('refreshAccessToken marks invalid_grant as needing a new sign-in', async () => {
  const { fetchImpl } = makeFetchSpy(() => jsonResponse({ error: 'invalid_grant' }, 400));
  const error = await catchAuthError(refreshAccessToken(CLIENT_ID, 'dead-refresh', fetchImpl));
  assert.equal(error.code, 'invalid_grant');
  assert.equal(error.needsReauth, true);
  assert.match(error.message, /session expired/);
});

test('SpotifyAuth saves login tokens and reuses the access token until it nears expiry', async (t: TestContext) => {
  const tmp = makeTempDir('auth');
  t.after(tmp.cleanup);
  const store = new Store(tmp.dir);
  const { fetchImpl, calls } = makeFetchSpy(() => jsonResponse(tokenBody()));
  const auth = new SpotifyAuth(store, () => CLIENT_ID, silentLog, fetchImpl);

  assert.equal(auth.isLoggedIn, false);
  const missing = await catchAuthError(auth.getAccessToken());
  assert.equal(missing.code, 'not_connected');

  const login = auth.beginLogin(REDIRECT);
  assert.ok(login.url.startsWith(SPOTIFY_AUTHORIZE_URL));

  await auth.completeLogin('the-code', login.verifier, REDIRECT);
  assert.equal(auth.isLoggedIn, true);
  assert.equal(store.loadTokens()?.refreshToken, 'refresh-1');
  assert.equal(calls.length, 1);

  assert.equal(await auth.getAccessToken(), 'access-1');
  assert.equal(await auth.getAccessToken(), 'access-1');
  assert.equal(calls.length, 1, 'a valid access token should be reused');
});

test('SpotifyAuth refreshes a forced or expiring token and keeps it on disk', async (t: TestContext) => {
  const tmp = makeTempDir('auth');
  t.after(tmp.cleanup);
  const store = new Store(tmp.dir);
  let refreshCount = 0;
  const { fetchImpl } = makeFetchSpy(() => {
    refreshCount++;
    return refreshCount === 1
      ? jsonResponse({ access_token: 'fresh-1', expires_in: 3600 })
      : jsonResponse({ access_token: 'fresh-2', refresh_token: 'rotated-refresh', expires_in: 3600 });
  });
  store.saveTokens({ refreshToken: 'saved-refresh', accessToken: 'valid-access', expiresAt: Date.now() + 3600_000, scope: '' });
  const auth = new SpotifyAuth(store, () => CLIENT_ID, silentLog, fetchImpl);
  assert.equal(auth.isLoggedIn, true);

  // The auth object holds the saved (valid) token, so a normal call is free.
  assert.equal(await auth.getAccessToken(), 'valid-access');
  assert.equal(refreshCount, 0);

  // Forcing a refresh gets a new access token and keeps the same refresh token.
  assert.equal(await auth.getAccessToken(true), 'fresh-1');
  assert.equal(store.loadTokens()?.refreshToken, 'saved-refresh');
  assert.equal(store.loadTokens()?.accessToken, 'fresh-1');

  // A rotated refresh token is stored too.
  assert.equal(await auth.getAccessToken(true), 'fresh-2');
  assert.equal(store.loadTokens()?.refreshToken, 'rotated-refresh');
  assert.equal(store.loadTokens()?.accessToken, 'fresh-2');
  assert.equal(refreshCount, 2);
});

test('SpotifyAuth expires the token on its own and shares one refresh between concurrent callers', async (t: TestContext) => {
  const tmp = makeTempDir('auth');
  t.after(tmp.cleanup);
  const store = new Store(tmp.dir);
  store.saveTokens({ refreshToken: 'r1', accessToken: 'old-access', expiresAt: Date.now() - 1000, scope: '' });

  let refreshes = 0;
  const { fetchImpl } = makeFetchSpy(async () => {
    refreshes++;
    await sleep(20);
    return jsonResponse({ access_token: `new-${refreshes}`, expires_in: 3600 });
  });
  const auth = new SpotifyAuth(store, () => CLIENT_ID, silentLog, fetchImpl);

  const tokens = await Promise.all([auth.getAccessToken(), auth.getAccessToken(), auth.getAccessToken(true)]);
  assert.deepEqual(tokens, ['new-1', 'new-1', 'new-1']);
  assert.equal(refreshes, 1);
  assert.equal(store.loadTokens()?.accessToken, 'new-1');
});

test('SpotifyAuth forgets everything when a refresh is rejected', async (t: TestContext) => {
  const tmp = makeTempDir('auth');
  t.after(tmp.cleanup);
  const store = new Store(tmp.dir);
  store.saveTokens({ refreshToken: 'dead', accessToken: '', expiresAt: 0, scope: '' });
  const { fetchImpl } = makeFetchSpy(() => jsonResponse({ error: 'invalid_grant' }, 400));
  const auth = new SpotifyAuth(store, () => CLIENT_ID, silentLog, fetchImpl);

  const error = await catchAuthError(auth.getAccessToken());
  assert.equal(error.needsReauth, true);
  assert.equal(auth.isLoggedIn, false);
  assert.equal(store.loadTokens(), null);
});

test('SpotifyAuth does not save tokens when the user disconnects mid-refresh', async (t: TestContext) => {
  const tmp = makeTempDir('auth');
  t.after(tmp.cleanup);
  const store = new Store(tmp.dir);
  store.saveTokens({ refreshToken: 'r1', accessToken: '', expiresAt: 0, scope: '' });
  const { fetchImpl } = makeFetchSpy(async () => {
    await sleep(25);
    return jsonResponse({ access_token: 'late-token', refresh_token: 'late-refresh', expires_in: 3600 });
  });
  const auth = new SpotifyAuth(store, () => CLIENT_ID, silentLog, fetchImpl);

  const pending = auth.getAccessToken();
  auth.logout();
  const error = await catchAuthError(pending);
  assert.equal(error.code, 'stale');
  assert.equal(auth.isLoggedIn, false);
  assert.equal(store.loadTokens(), null);
});

test('SpotifyAuth asks for a Client ID before starting a login', (t: TestContext) => {
  const tmp = makeTempDir('auth');
  t.after(tmp.cleanup);
  const store = new Store(tmp.dir);
  const auth = new SpotifyAuth(store, () => '', silentLog);
  assert.throws(
    () => auth.beginLogin(REDIRECT),
    (error: unknown) => error instanceof SpotifyAuthError && error.code === 'no_client_id',
  );
});
