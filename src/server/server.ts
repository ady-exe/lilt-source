import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { UserError } from '../errors.ts';
import type { Log } from '../log.ts';

const MAX_BODY_BYTES = 32 * 1024;

/** The dashboard files, bundled as text by main.ts (see scripts/build.mjs). */
export interface DashboardAssets {
  html: string;
  css: string;
  js: string;
  logo: string;
}

export interface DashboardBackend {
  getState(): unknown;
  updateConfig(input: unknown): void;
  beginSpotifyLogin(): string;
  completeSpotifyLogin(input: { code: string; state: string; error?: string }): Promise<void>;
  logoutSpotify(): void;
  reconnectDiscord(): void;
  testPresence(): void;
}

export interface DashboardServerOptions {
  port: number;
  log: Log;
  assets: DashboardAssets;
}

const JSON_HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
};

const DASHBOARD_HEADERS = {
  'Content-Type': 'text/html; charset=utf-8',
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' https: data:",
    "connect-src 'self'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; '),
};

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function messagePage(options: { title: string; message: string; tone: 'ok' | 'error'; autoRedirect?: boolean }): string {
  const accent = options.tone === 'ok' ? '#5eead4' : '#ff7a8a';
  const icon = options.tone === 'ok' ? '♪' : '!';
  const redirect = options.autoRedirect
    ? '<meta http-equiv="refresh" content="2;url=/">'
    : '';
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${redirect}
<title>${escapeHtml(options.title)} · Lilt</title>
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 24px;
    background: radial-gradient(900px 500px at 15% 0%, #2a1e5c 0%, transparent 60%),
                radial-gradient(800px 500px at 100% 100%, #4b1d37 0%, transparent 55%), #090b12;
    color: #f4f1ea; font-family: "Segoe UI Variable Display", "Segoe UI", system-ui, sans-serif; }
  main { width: min(460px, 100%); padding: 34px 32px 30px; border-radius: 26px; text-align: center;
    background: rgba(20, 24, 40, .78); border: 1px solid rgba(255, 255, 255, .1);
    box-shadow: 0 30px 80px rgba(0, 0, 0, .45); }
  .mark { width: 54px; height: 54px; margin: 0 auto 18px; border-radius: 18px; display: grid; place-items: center;
    font-size: 26px; font-weight: 700; color: #120d1c; background: linear-gradient(135deg, #ffb38a, ${accent}); }
  h1 { margin: 0 0 10px; font-size: 24px; letter-spacing: -.02em; }
  p { margin: 0 0 22px; color: #b3b7c9; line-height: 1.55; font-size: 15px; }
  a { display: inline-block; padding: 11px 20px; border-radius: 999px; text-decoration: none; font-weight: 600; font-size: 14px;
    color: #140f1f; background: linear-gradient(135deg, #ffb38a, #ff7a8a); }
</style>
</head>
<body>
  <main>
    <div class="mark">${icon}</div>
    <h1>${escapeHtml(options.title)}</h1>
    <p>${escapeHtml(options.message)}</p>
    <a href="/">Back to Lilt</a>
  </main>
</body>
</html>`;
}

/**
 * The tiny local web server behind the dashboard, the Spotify login callback
 * and the JSON API the dashboard talks to. It only listens on 127.0.0.1.
 */
export class DashboardServer {
  private readonly backend: DashboardBackend;
  private readonly log: Log;
  private readonly assets: DashboardAssets;
  private readonly requestedPort: number;
  private listeningPort = 0;
  private server: Server | null = null;

  constructor(backend: DashboardBackend, options: DashboardServerOptions) {
    this.backend = backend;
    this.log = options.log;
    this.assets = options.assets;
    this.requestedPort = options.port;
  }

  get url(): string {
    return `http://127.0.0.1:${this.listeningPort}`;
  }

  get redirectUri(): string {
    return `${this.url}/callback`;
  }

  async start(): Promise<void> {
    const server = createServer((request, response) => {
      void this.handle(request, response).catch((error: unknown) => {
        this.log.error('Dashboard request failed', error);
        if (!response.headersSent) this.sendJson(response, 500, { error: 'Something went wrong in Lilt. Check the log.' });
        else response.end();
      });
    });

    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(this.requestedPort, '127.0.0.1', () => {
        server.removeListener('error', reject);
        const address = server.address() as AddressInfo | null;
        this.listeningPort = address ? address.port : this.requestedPort;
        resolve();
      });
    });
    this.server = server;
  }

  async stop(): Promise<void> {
    const server = this.server;
    this.server = null;
    if (!server) return;
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    });
  }

  private async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const host = (request.headers.host ?? '').toLowerCase();
    const allowedHosts = new Set([`127.0.0.1:${this.listeningPort}`, `localhost:${this.listeningPort}`]);
    if (!allowedHosts.has(host)) {
      this.sendText(response, 403, 'Forbidden');
      return;
    }

    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    const path = url.pathname;
    const method = request.method ?? 'GET';

    if (method === 'GET') {
      switch (path) {
        case '/':
        case '/index.html':
          this.send(response, 200, DASHBOARD_HEADERS, this.assets.html);
          return;
        case '/dashboard.css':
          this.send(response, 200, { 'Content-Type': 'text/css; charset=utf-8', 'Cache-Control': 'no-store' }, this.assets.css);
          return;
        case '/dashboard.js':
          this.send(response, 200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store' }, this.assets.js);
          return;
        case '/logo.svg':
          this.send(response, 200, { 'Content-Type': 'image/svg+xml; charset=utf-8', 'Cache-Control': 'max-age=3600' }, this.assets.logo);
          return;
        case '/favicon.ico':
          this.send(response, 200, { 'Content-Type': 'image/svg+xml; charset=utf-8', 'Cache-Control': 'max-age=3600' }, this.assets.logo);
          return;
        case '/api/state':
          this.sendJson(response, 200, this.backend.getState());
          return;
        case '/api/spotify/login':
          this.handleSpotifyLogin(response);
          return;
        case '/callback':
          await this.handleSpotifyCallback(url, response);
          return;
      }
    }

    if (path.startsWith('/api/')) {
      if (method !== 'POST') {
        this.sendJson(response, 405, { error: 'Method not allowed.' });
        return;
      }
      this.checkOrigin(request, host, response);
      await this.handleApiPost(path, request, response);
      return;
    }

    this.sendText(response, 404, 'Not found');
  }

  private checkOrigin(request: IncomingMessage, host: string, response: ServerResponse): boolean {
    const origin = request.headers.origin;
    if (origin && origin.toLowerCase() !== `http://${host}`) {
      this.sendJson(response, 403, { error: 'Cross-origin requests are not allowed.' });
      return false;
    }
    return true;
  }

  private handleSpotifyLogin(response: ServerResponse): void {
    try {
      const authorizeUrl = this.backend.beginSpotifyLogin();
      this.send(response, 302, { Location: authorizeUrl, 'Cache-Control': 'no-store' }, '');
    } catch (error) {
      if (error instanceof UserError) {
        this.send(response, 400, DASHBOARD_HEADERS, messagePage({ title: 'Could not connect Spotify', message: error.message, tone: 'error' }));
      } else {
        this.log.error('Failed to start Spotify login', error);
        this.send(response, 500, DASHBOARD_HEADERS, messagePage({ title: 'Could not connect Spotify', message: 'Something went wrong. Check the Lilt log for details.', tone: 'error' }));
      }
    }
  }

  private async handleSpotifyCallback(url: URL, response: ServerResponse): Promise<void> {
    const state = url.searchParams.get('state') ?? '';
    const code = url.searchParams.get('code') ?? '';
    const error = url.searchParams.get('error') ?? undefined;

    try {
      await this.backend.completeSpotifyLogin({ code, state, error });
      this.send(
        response,
        200,
        DASHBOARD_HEADERS,
        messagePage({
          title: "Spotify is connected",
          message: "You're all set. Lilt is returning you to the dashboard — start a song and your lyric will appear on Discord.",
          tone: 'ok',
          autoRedirect: true,
        }),
      );
    } catch (caught) {
      const message = caught instanceof UserError
        ? caught.message
        : 'Spotify sign-in did not finish. Press Connect Spotify in the dashboard to try again.';
      if (!(caught instanceof UserError)) this.log.error('Spotify login callback failed', caught);
      this.send(
        response,
        400,
        DASHBOARD_HEADERS,
        messagePage({ title: 'Spotify sign-in did not finish', message, tone: 'error' }),
      );
    }
  }

  private async handleApiPost(path: string, request: IncomingMessage, response: ServerResponse): Promise<void> {
    try {
      switch (path) {
        case '/api/config': {
          const contentType = (request.headers['content-type'] ?? '').toLowerCase();
          if (!contentType.includes('application/json')) {
            throw new UserError('Send settings as JSON.');
          }
          const body = await this.readJsonBody(request);
          this.backend.updateConfig(body);
          this.sendJson(response, 200, this.backend.getState());
          return;
        }
        case '/api/spotify/logout':
          this.backend.logoutSpotify();
          this.sendJson(response, 200, this.backend.getState());
          return;
        case '/api/discord/reconnect':
          this.backend.reconnectDiscord();
          this.sendJson(response, 200, this.backend.getState());
          return;
        case '/api/presence/test':
          this.backend.testPresence();
          this.sendJson(response, 200, this.backend.getState());
          return;
        default:
          this.sendJson(response, 404, { error: 'Unknown API endpoint.' });
      }
    } catch (error) {
      if (error instanceof UserError) {
        this.sendJson(response, 400, { error: error.message });
      } else {
        this.log.error(`API request failed for ${path}`, error);
        this.sendJson(response, 500, { error: 'Something went wrong in Lilt. Check the log for details.' });
      }
    }
  }

  private async readJsonBody(request: IncomingMessage): Promise<unknown> {
    const chunks: Buffer[] = [];
    let total = 0;
    for await (const chunk of request) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buffer.length;
      if (total > MAX_BODY_BYTES) throw new UserError('Request body is too large.');
      chunks.push(buffer);
    }
    const text = Buffer.concat(chunks).toString('utf8').trim();
    if (!text) throw new UserError('Request body is empty.');
    try {
      return JSON.parse(text) as unknown;
    } catch {
      throw new UserError('Request body is not valid JSON.');
    }
  }

  private sendJson(response: ServerResponse, status: number, value: unknown): void {
    this.send(response, status, JSON_HEADERS, JSON.stringify(value));
  }

  private sendText(response: ServerResponse, status: number, body: string): void {
    this.send(response, status, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }, body);
  }

  private send(response: ServerResponse, status: number, headers: Record<string, string>, body: string): void {
    response.writeHead(status, headers);
    response.end(body);
  }
}
