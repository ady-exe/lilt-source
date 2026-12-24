import { createHash, randomBytes } from 'node:crypto';
import type { Log } from '../log.ts';
import type { SpotifyTokens, Store } from '../store.ts';

export const SPOTIFY_AUTHORIZE_URL = 'https://accounts.spotify.com/authorize';
export const SPOTIFY_TOKEN_URL = 'https://accounts.spotify.com/api/token';

/** The two scopes Lilt needs: read what is playing, and how far into it we are. */
export const SPOTIFY_SCOPES = ['user-read-currently-playing', 'user-read-playback-state'];

export class SpotifyAuthError extends Error {
  readonly code: string;
  /** True when the user has to press "Connect Spotify" again. */
  readonly needsReauth: boolean;

  constructor(message: string, code: string, needsReauth = false) {
    super(message);
    this.name = 'SpotifyAuthError';
    this.code = code;
    this.needsReauth = needsReauth;
  }
}

function base64Url(input: Buffer): string {
  return input.toString('base64url');
}

/** PKCE: the verifier stays on this PC, only its SHA-256 hash goes to Spotify. */
export function pkceChallenge(verifier: string): string {
  return base64Url(createHash('sha256').update(verifier).digest());
}

export function createPkce(): { verifier: string; challenge: string } {
  const verifier = base64Url(randomBytes(32));
  return { verifier, challenge: pkceChallenge(verifier) };
}

export interface LoginStart {
  url: string;
  state: string;
  verifier: string;
}

export function createLogin(clientId: string, redirectUri: string): LoginStart {
  const { verifier, challenge } = createPkce();
  const state = base64Url(randomBytes(16));
  const url = new URL(SPOTIFY_AUTHORIZE_URL);
  url.search = new URLSearchParams({
    client_id: clientId,
    response_type: 'code',
    redirect_uri: redirectUri,
    state,
    scope: SPOTIFY_SCOPES.join(' '),
    code_challenge_method: 'S256',
    code_challenge: challenge,
  }).toString();
  return { url: url.toString(), state, verifier };
}

interface RawTokenResponse {
  access_token?: unknown;
  token_type?: unknown;
  expires_in?: unknown;
  refresh_token?: unknown;
  scope?: unknown;
  error?: unknown;
  error_description?: unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function requestTokens(
  fetchImpl: typeof fetch,
  params: Record<string, string>,
  options: { invalidGrantMessage: string; invalidGrantNeedsReauth: boolean },
): Promise<{ tokens: SpotifyTokens; refreshTokenReturned: boolean }> {
  let response: Response;
  try {
    response = await fetchImpl(SPOTIFY_TOKEN_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: new URLSearchParams(params).toString(),
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new SpotifyAuthError('Could not reach Spotify. Check your internet connection and try again.', 'network');
  }

  const text = await response.text();
  let body: RawTokenResponse = {};
  try {
    const parsed: unknown = JSON.parse(text);
    if (isRecord(parsed)) body = parsed;
  } catch {
    // Handled below as an unexpected response.
  }

  if (!response.ok) {
    const code = typeof body.error === 'string' ? body.error : `http_${response.status}`;
    if (code === 'invalid_grant') {
      throw new SpotifyAuthError(options.invalidGrantMessage, code, options.invalidGrantNeedsReauth);
    }
    if (code === 'invalid_client' || code === 'unauthorized_client') {
      throw new SpotifyAuthError('Spotify rejected the Client ID. Double-check it in your Spotify app settings.', code);
    }
    const detail = typeof body.error_description === 'string' && body.error_description
      ? ` (${body.error_description})`
      : '';
    throw new SpotifyAuthError(`Spotify sign-in failed${detail}.`, code);
  }

  const accessToken = typeof body.access_token === 'string' ? body.access_token : '';
  const expiresIn = typeof body.expires_in === 'number' ? body.expires_in : 0;
  const refreshToken = typeof body.refresh_token === 'string' ? body.refresh_token : '';
  if (!accessToken || expiresIn <= 0) {
    throw new SpotifyAuthError('Spotify returned an unexpected sign-in response. Try again.', 'bad_response');
  }

  return {
    tokens: {
      accessToken,
      refreshToken,
      expiresAt: Date.now() + expiresIn * 1000,
      scope: typeof body.scope === 'string' ? body.scope : '',
    },
    refreshTokenReturned: refreshToken.length > 0,
  };
}

export async function exchangeCode(
  clientId: string,
  code: string,
  verifier: string,
  redirectUri: string,
  fetchImpl: typeof fetch = fetch,
): Promise<SpotifyTokens> {
  const result = await requestTokens(
    fetchImpl,
    {
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri,
      client_id: clientId,
      code_verifier: verifier,
    },
    {
      invalidGrantMessage: 'Spotify did not accept the sign-in code. Press Connect Spotify and try again.',
      invalidGrantNeedsReauth: false,
    },
  );
  if (!result.refreshTokenReturned) {
    throw new SpotifyAuthError('Spotify did not return a refresh token. Try connecting again.', 'bad_response');
  }
  return result.tokens;
}

export async function refreshAccessToken(
  clientId: string,
  refreshToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<SpotifyTokens> {
  const result = await requestTokens(
    fetchImpl,
    {
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
      client_id: clientId,
    },
    {
      invalidGrantMessage: 'Your Spotify session expired. Press Connect Spotify to sign in again.',
      invalidGrantNeedsReauth: true,
    },
  );
  return {
    ...result.tokens,
    // Spotify usually keeps the same refresh token, but it may rotate it.
    refreshToken: result.refreshTokenReturned ? result.tokens.refreshToken : refreshToken,
  };
}

/**
 * Owns the Spotify tokens: starts the login, completes it, refreshes access
 * tokens before they expire, and forgets everything on logout.
 */
export class SpotifyAuth {
  private tokens: SpotifyTokens | null;
  private refreshing: Promise<string> | null = null;
  private readonly store: Store;
  private readonly getClientId: () => string;
  private readonly fetchImpl: typeof fetch;
  private readonly log: Log;

  constructor(store: Store, getClientId: () => string, log: Log, fetchImpl: typeof fetch = fetch) {
    this.store = store;
    this.getClientId = getClientId;
    this.log = log;
    this.fetchImpl = fetchImpl;
    this.tokens = store.loadTokens();
  }

  get isLoggedIn(): boolean {
    return this.tokens !== null;
  }

  beginLogin(redirectUri: string): LoginStart {
    return createLogin(this.requireClientId(), redirectUri);
  }

  async completeLogin(code: string, verifier: string, redirectUri: string): Promise<void> {
    const tokens = await exchangeCode(this.requireClientId(), code, verifier, redirectUri, this.fetchImpl);
    this.save(tokens);
  }

  logout(): void {
    this.tokens = null;
    this.store.clearTokens();
  }

  /**
   * Returns a usable access token. Refreshes ahead of expiry, or immediately
   * when force is true (after Spotify answers 401). Concurrent callers share
   * one refresh request.
   */
  async getAccessToken(force = false): Promise<string> {
    const tokens = this.tokens;
    if (!tokens) {
      throw new SpotifyAuthError('Connect Spotify in the dashboard to continue.', 'not_connected');
    }
    if (!force && tokens.accessToken && tokens.expiresAt - Date.now() > 60_000) {
      return tokens.accessToken;
    }
    if (!this.refreshing) {
      this.refreshing = this.refresh(tokens).finally(() => {
        this.refreshing = null;
      });
    }
    return this.refreshing;
  }

  private async refresh(expired: SpotifyTokens): Promise<string> {
    try {
      const fresh = await refreshAccessToken(this.requireClientId(), expired.refreshToken, this.fetchImpl);
      // The user may have pressed Disconnect while the request was in flight.
      if (this.tokens !== expired) {
        throw new SpotifyAuthError('Spotify was disconnected.', 'stale');
      }
      this.save(fresh);
      return fresh.accessToken;
    } catch (error) {
      if (error instanceof SpotifyAuthError && error.needsReauth) {
        this.logout();
      }
      throw error;
    }
  }

  private save(tokens: SpotifyTokens): void {
    this.tokens = tokens;
    this.store.saveTokens(tokens);
  }

  private requireClientId(): string {
    const clientId = this.getClientId();
    if (!clientId) throw new SpotifyAuthError('Add your Spotify Client ID in the dashboard first.', 'no_client_id');
    return clientId;
  }
}
