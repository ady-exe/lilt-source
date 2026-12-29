import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { UserError } from '../errors.ts';
import type { Log } from '../log.ts';
import { APP_VERSION } from '../version.ts';

const MAX_BODY_BYTES = 32 * 1024;
const PROBE_TIMEOUT_MS = 1500;

/** Marker that identifies a local HTTP service as Lilt. */
export const LILT_APP_ID = 'lilt';

export interface LiltHealth {
  app: typeof LILT_APP_ID;
  version: string;
}

/**
 * Ask whatever is listening on the dashboard port to identify itself.
 * Returns Lilt's version when this is a running Lilt, otherwise null.
 */
export async function probeRunningLilt(port: number, timeoutMs = PROBE_TIMEOUT_MS): Promise<LiltHealth | null> {
  if (!Number.isInteger(port) || port <= 0 || port > 65535) return null;
  try {
    const response = await fetch(`http://127.0.0.1:${port}/api/health`, {
      headers: { Accept: 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (response.status !== 200) {
      await response.body?.cancel().catch(() => {});
      return null;
    }
    const body = (await response.json()) as Partial<LiltHealth> | null;
    if (!body || body.app !== LILT_APP_ID || typeof body.version !== 'string') return null;
    return { app: LILT_APP_ID, version: body.version };
  } catch {
    return null;
  }
}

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
  reconnectDiscord(): void;
  testPresence(): void;
  seekPlayback(input: unknown): void | Promise<void>;
  controlPlayback(input: unknown): void | Promise<void>;
  reconnectSpotify(): void;
  resetLocalData(input: unknown): void;
  setPresencePaused(input: unknown): void;
  setStartup(input: unknown): unknown;
  checkForUpdates(): void | Promise<void>;
  downloadUpdate(): void | Promise<void>;
  installUpdate(): void;
  cancelUpdateInstall(input: unknown): void;
  getUpdatePlan(): unknown | null;
  getHostState(): unknown;
  requestQuit(): void;
  requestStop(): void;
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

const POST_ENDPOINTS = new Set([
  '/api/config',
  '/api/discord/reconnect',
  '/api/presence/test',
  '/api/playback/seek',
  '/api/playback/control',
  '/api/spotify/reconnect',
  '/api/startup',
  '/api/update/check',
  '/api/update/download',
  '/api/update/install',
  '/api/update/cancel-install',
  '/api/data/reset',
  '/api/presence/pause',
  '/api/app/quit',
  '/api/app/stop',
]);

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

/**
 * The tiny local web server behind the dashboard and the JSON API it talks
 * to. It only listens on 127.0.0.1 and only answers requests addressed to it.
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
        case '/api/health': {
          const health: LiltHealth = { app: LILT_APP_ID, version: APP_VERSION };
          this.sendJson(response, 200, health);
          return;
        }
        case '/api/state':
          this.sendJson(response, 200, this.backend.getState());
          return;
        case '/api/host':
          this.sendJson(response, 200, this.backend.getHostState());
          return;
        case '/api/update/plan': {
          const plan = this.backend.getUpdatePlan();
          if (plan) this.sendJson(response, 200, plan);
          else this.sendJson(response, 404, { error: 'No update is waiting to be installed.' });
          return;
        }
      }
    }

    if (path.startsWith('/api/')) {
      if (method !== 'POST') {
        if (POST_ENDPOINTS.has(path)) this.sendJson(response, 405, { error: 'Method not allowed.' });
        else this.sendJson(response, 404, { error: 'Unknown API endpoint.' });
        return;
      }
      if (!this.checkOrigin(request, host, response)) return;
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

  private async handleApiPost(path: string, request: IncomingMessage, response: ServerResponse): Promise<void> {
    try {
      switch (path) {
        case '/api/config': {
          const body = await this.readJsonRequest(request, 'Send settings as JSON.');
          this.backend.updateConfig(body);
          this.sendJson(response, 200, this.backend.getState());
          return;
        }
        case '/api/playback/seek': {
          const body = await this.readJsonRequest(request, 'Send the seek position as JSON.');
          await this.backend.seekPlayback(body);
          this.sendJson(response, 200, this.backend.getState());
          return;
        }
        case '/api/playback/control': {
          const body = await this.readJsonRequest(request, 'Send the playback action as JSON.');
          await this.backend.controlPlayback(body);
          this.sendJson(response, 200, this.backend.getState());
          return;
        }
        case '/api/spotify/reconnect':
          this.backend.reconnectSpotify();
          this.sendJson(response, 200, this.backend.getState());
          return;
        case '/api/startup': {
          const body = await this.readJsonRequest(request, 'Send the Start with Windows choice as JSON.');
          this.backend.setStartup(body);
          this.sendJson(response, 200, this.backend.getState());
          return;
        }
        case '/api/update/check':
          await this.backend.checkForUpdates();
          this.sendJson(response, 200, this.backend.getState());
          return;
        case '/api/update/download':
          await this.backend.downloadUpdate();
          this.sendJson(response, 200, this.backend.getState());
          return;
        case '/api/update/install':
          this.backend.installUpdate();
          this.sendJson(response, 200, this.backend.getState());
          return;
        case '/api/update/cancel-install': {
          const body = await this.readJsonBody(request);
          this.backend.cancelUpdateInstall(body);
          this.sendJson(response, 200, this.backend.getState());
          return;
        }
        case '/api/discord/reconnect':
          this.backend.reconnectDiscord();
          this.sendJson(response, 200, this.backend.getState());
          return;
        case '/api/presence/test':
          this.backend.testPresence();
          this.sendJson(response, 200, this.backend.getState());
          return;
        case '/api/data/reset': {
          const body = await this.readJsonRequest(request, 'Send the reset choice as JSON.');
          this.backend.resetLocalData(body);
          this.sendJson(response, 200, this.backend.getState());
          return;
        }
        case '/api/presence/pause': {
          const body = await this.readJsonRequest(request, 'Send whether presence is paused as JSON.');
          this.backend.setPresencePaused(body);
          this.sendJson(response, 200, this.backend.getState());
          return;
        }
        case '/api/app/quit':
          this.backend.requestQuit();
          this.sendJson(response, 200, { ok: true });
          return;
        case '/api/app/stop':
          this.backend.requestStop();
          this.sendJson(response, 200, { ok: true });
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

  private async readJsonRequest(request: IncomingMessage, wrongTypeMessage: string): Promise<unknown> {
    const contentType = (request.headers['content-type'] ?? '').toLowerCase();
    if (!contentType.includes('application/json')) throw new UserError(wrongTypeMessage);
    return this.readJsonBody(request);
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
