import { createHash, createPublicKey, verify } from 'node:crypto';
import { createWriteStream, existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { UserError } from './errors.ts';
import type { Log } from './log.ts';
import { UPDATE_SIGNING_KEY_ID, UPDATE_SIGNING_PUBLIC_KEY } from './updateSigningKey.ts';

export const UPDATE_REPO = 'ady-exe/lilt';
export const UPDATE_API_URL = `https://api.github.com/repos/${UPDATE_REPO}/releases/latest`;
export const UPDATE_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;
export const UPDATE_STARTUP_DELAY_MS = 3000;
const UPDATE_TIMEOUT_MS = 20_000;
const DOWNLOAD_TIMEOUT_MS = 10 * 60 * 1000;
const MAX_RELEASE_NOTES = 6000;

export type UpdateStatus =
  | 'idle'
  | 'checking'
  | 'up-to-date'
  | 'available'
  | 'downloading'
  | 'ready'
  | 'installing'
  | 'error';

export interface UpdateState {
  currentVersion: string;
  status: UpdateStatus;
  latestVersion: string | null;
  releaseName: string | null;
  releaseUrl: string | null;
  notes: string | null;
  publishedAt: string | null;
  checkedAt: number | null;
  error: string | null;
  /** 0-100 while downloading, otherwise null. */
  progress: number | null;
  /** True once the downloaded file has been verified and can be installed. */
  ready: boolean;
  autoCheck: boolean;
  /** True when updates must be downloaded and installed manually (Linux). */
  manualOnly: boolean;
}

export interface UpdateInstallPlan {
  version: string;
  file: string;
  sha256: string;
}

export interface HostUpdateState {
  available: boolean;
  version: string | null;
  ready: boolean;
  installRequested: boolean;
}

interface ReleaseAsset {
  name: string;
  browser_download_url: string;
  size?: number;
}

interface ReleaseInfo {
  version: string;
  name: string;
  htmlUrl: string;
  notes: string;
  publishedAt: string;
  exeUrl: string;
  checksumUrl: string;
  signatureUrl: string;
  exeSize: number | null;
}

export interface UpdateServiceOptions {
  currentVersion: string;
  downloadDir: string;
  fetchImpl?: typeof fetch;
  log?: Log;
  now?: () => number;
  autoCheck?: () => boolean;
  apiUrl?: string;
  startupDelayMs?: number;
  intervalMs?: number;
  /** Override the embedded release-signing public key (for tests). */
  publicKeyPem?: string;
  /** Override the embedded release-signing key id (for tests). */
  signingKeyId?: string;
  /** Platform deciding whether in-app install is available (defaults to process.platform). */
  platform?: NodeJS.Platform;
}

function parseVersion(value: string): [number, number, number] | null {
  const match = /^v?(\d+)\.(\d+)\.(\d+)/i.exec(value.trim());
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

/** -1 when a is older than b, 0 when equal, 1 when a is newer. */
export function compareVersions(a: string, b: string): number {
  const left = parseVersion(a);
  const right = parseVersion(b);
  if (!left || !right) return 0;
  for (let i = 0; i < 3; i++) {
    const aPart = left[i] ?? 0;
    const bPart = right[i] ?? 0;
    if (aPart !== bPart) return aPart < bPart ? -1 : 1;
  }
  return 0;
}

export function isNewerVersion(latest: string, current: string): boolean {
  return compareVersions(latest, current) > 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function parseChecksum(body: string): string | null {
  for (const line of body.split(/\r?\n/)) {
    const match = /^([a-f0-9]{64})\s+\*?Lilt\.exe\s*$/i.exec(line.trim());
    if (match && match[1]) return match[1].toLowerCase();
  }
  return null;
}

/**
 * Verifies a SHA256SUMS.txt.sig manifest with the embedded Ed25519 release key.
 * The signature covers the exact bytes of SHA256SUMS.txt, so a changed checksum
 * or a signature made by any other key is rejected.
 */
export function verifyUpdateSignature(
  checksumText: string,
  signatureText: string,
  publicKeyPem: string = UPDATE_SIGNING_PUBLIC_KEY,
  expectedKeyId: string = UPDATE_SIGNING_KEY_ID,
): boolean {
  try {
    const parsed = JSON.parse(signatureText) as unknown;
    if (!isRecord(parsed)) return false;
    if (parsed.version !== 1 || parsed.algorithm !== 'ed25519' || parsed.file !== 'SHA256SUMS.txt') return false;
    if (parsed.keyId !== expectedKeyId || typeof parsed.signature !== 'string') return false;
    const signature = Buffer.from(parsed.signature, 'base64');
    if (signature.length !== 64) return false;
    return verify(null, Buffer.from(checksumText, 'utf8'), createPublicKey(publicKeyPem), signature);
  } catch {
    return false;
  }
}

function parseRelease(raw: unknown): ReleaseInfo | null {
  if (!isRecord(raw)) return null;
  const tag = text(raw.tag_name).trim();
  const version = tag.replace(/^v/i, '');
  if (!parseVersion(version)) return null;
  const assets: ReleaseAsset[] = [];
  if (Array.isArray(raw.assets)) {
    for (const item of raw.assets) {
      if (!isRecord(item)) continue;
      const name = text(item.name);
      const url = text(item.browser_download_url);
      if (!name || !url) continue;
      assets.push({ name, browser_download_url: url, size: typeof item.size === 'number' ? item.size : undefined });
    }
  }
  const exe = assets.find((asset) => asset.name === 'Lilt.exe');
  const checksum = assets.find((asset) => asset.name === 'SHA256SUMS.txt');
  const signature = assets.find((asset) => asset.name === 'SHA256SUMS.txt.sig');
  if (!exe || !checksum) return null;
  return {
    version,
    name: text(raw.name) || `Lilt ${version}`,
    htmlUrl: text(raw.html_url),
    notes: text(raw.body).slice(0, MAX_RELEASE_NOTES),
    publishedAt: text(raw.published_at),
    exeUrl: exe.browser_download_url,
    checksumUrl: checksum.browser_download_url,
    signatureUrl: signature ? signature.browser_download_url : '',
    exeSize: exe.size ?? null,
  };
}

class UpdateError extends Error {}

/**
 * Checks GitHub Releases for a newer Lilt, downloads the new Lilt.exe into a
 * per-user updates folder, verifies it against the release's SHA256SUMS.txt,
 * and then asks the desktop host to swap the executable and restart. User
 * data lives in a different folder and is never touched by this process.
 */
export class UpdateService {
  private readonly currentVersion: string;
  private readonly downloadDir: string;
  private readonly fetchImpl: typeof fetch;
  private readonly log: Log | null;
  private readonly now: () => number;
  private readonly autoCheck: () => boolean;
  private readonly apiUrl: string;
  private readonly startupDelayMs: number;
  private readonly intervalMs: number;
  private readonly publicKeyPem: string;
  private readonly signingKeyId: string;
  private readonly canInstall: boolean;

  private stopped = true;
  private startupTimer: NodeJS.Timeout | null = null;
  private intervalTimer: NodeJS.Timeout | null = null;
  private checkPromise: Promise<void> | null = null;
  private downloadPromise: Promise<void> | null = null;
  private latest: ReleaseInfo | null = null;
  private readyVersion: string | null = null;
  private readyFile: string | null = null;
  private readySha: string | null = null;
  private installRequested = false;

  private state: UpdateState;

  constructor(options: UpdateServiceOptions) {
    this.currentVersion = options.currentVersion;
    this.downloadDir = options.downloadDir;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.log = options.log ?? null;
    this.now = options.now ?? Date.now;
    this.autoCheck = options.autoCheck ?? (() => true);
    this.apiUrl = options.apiUrl ?? UPDATE_API_URL;
    this.startupDelayMs = options.startupDelayMs ?? UPDATE_STARTUP_DELAY_MS;
    this.intervalMs = options.intervalMs ?? UPDATE_CHECK_INTERVAL_MS;
    this.publicKeyPem = options.publicKeyPem ?? UPDATE_SIGNING_PUBLIC_KEY;
    this.signingKeyId = options.signingKeyId ?? UPDATE_SIGNING_KEY_ID;
    this.canInstall = (options.platform ?? process.platform) === 'win32';
    this.state = this.emptyState();
  }

  private emptyState(): UpdateState {
    return {
      currentVersion: this.currentVersion,
      status: 'idle',
      latestVersion: null,
      releaseName: null,
      releaseUrl: null,
      notes: null,
      publishedAt: null,
      checkedAt: null,
      error: null,
      progress: null,
      ready: false,
      autoCheck: this.autoCheck(),
      manualOnly: !this.canInstall,
    };
  }

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.schedule(this.startupDelayMs);
  }

  stop(): void {
    this.stopped = true;
    this.clearTimers();
  }

  /** Call after the user changes the "check automatically" setting. */
  refreshSchedule(): void {
    this.state.autoCheck = this.autoCheck();
    if (this.stopped) return;
    const wasScheduled = this.startupTimer !== null || this.intervalTimer !== null;
    if (!this.state.autoCheck) {
      this.clearTimers();
      return;
    }
    if (!wasScheduled) {
      this.schedule(this.state.checkedAt === null ? this.startupDelayMs : 0);
    }
  }

  getState(): UpdateState {
    this.state.autoCheck = this.autoCheck();
    return { ...this.state };
  }

  getHostState(): HostUpdateState {
    const latest = this.latest;
    return {
      available: Boolean(latest && isNewerVersion(latest.version, this.currentVersion)),
      version: latest?.version ?? this.state.latestVersion,
      ready: this.state.ready,
      installRequested: this.installRequested,
    };
  }

  /** The host calls this to learn which file to install and where it came from. */
  getInstallPlan(): UpdateInstallPlan | null {
    if (!this.installRequested || this.state.status !== 'installing') return null;
    if (!this.readyVersion || !this.readyFile || !this.readySha) return null;
    if (!existsSync(this.readyFile)) return null;
    return { version: this.readyVersion, file: this.readyFile, sha256: this.readySha };
  }

  /** The host could not start the updater; put the button back and explain why. */
  cancelInstall(message: string): void {
    if (!this.installRequested) return;
    this.installRequested = false;
    this.state.status = 'ready';
    this.state.error = message || 'Lilt could not start the update. Try again.';
    this.state.progress = null;
    this.log?.warn(`Update install cancelled: ${this.state.error}`);
  }

  private clearTimers(): void {
    if (this.startupTimer) {
      clearTimeout(this.startupTimer);
      this.startupTimer = null;
    }
    if (this.intervalTimer) {
      clearInterval(this.intervalTimer);
      this.intervalTimer = null;
    }
  }

  private schedule(delayMs: number): void {
    this.clearTimers();
    if (this.stopped || !this.state.autoCheck) return;
    this.startupTimer = setTimeout(() => {
      this.startupTimer = null;
      if (this.stopped || !this.autoCheck()) return;
      void this.check(false);
    }, Math.max(0, delayMs));
    this.startupTimer.unref?.();
    this.intervalTimer = setInterval(() => {
      if (this.stopped || !this.autoCheck()) return;
      void this.check(false);
    }, this.intervalMs);
    this.intervalTimer.unref?.();
  }

  /** Ask GitHub for the latest release. Returns the resulting state. */
  async check(manual = true): Promise<UpdateState> {
    if (this.checkPromise) {
      await this.checkPromise;
      return this.getState();
    }
    if (this.downloadPromise) return this.getState();
    if (this.installRequested) return this.getState();
    if (this.state.ready) return this.getState();

    this.state.autoCheck = this.autoCheck();
    this.state.status = 'checking';
    this.state.error = null;
    this.state.progress = null;
    const promise = this.runCheck(manual).finally(() => {
      this.checkPromise = null;
    });
    this.checkPromise = promise;
    await promise;
    return this.getState();
  }

  private async runCheck(manual: boolean): Promise<void> {
    const checkedAt = this.now();
    try {
      const response = await this.fetchImpl(this.apiUrl, {
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': 'Lilt-Update-Checker',
          'X-GitHub-Api-Version': '2022-11-28',
        },
        signal: AbortSignal.timeout(UPDATE_TIMEOUT_MS),
      });
      if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        if (response.status === 403 || response.status === 429) {
          throw new UpdateError('GitHub is busy right now. Try checking for updates again in a few minutes.');
        }
        if (response.status === 404) throw new UpdateError('No Lilt release was found on GitHub.');
        throw new UpdateError(`GitHub could not answer the update check (HTTP ${response.status}).`);
      }
      const raw = (await response.json()) as unknown;
      if (isRecord(raw) && (raw.draft === true || raw.prerelease === true)) {
        throw new UpdateError('No published Lilt release was found on GitHub.');
      }
      const release = parseRelease(raw);
      if (!release) throw new UpdateError('The latest GitHub release has no Windows download.');

      this.state.checkedAt = checkedAt;
      this.state.latestVersion = release.version;
      this.state.releaseName = release.name;
      this.state.releaseUrl = release.htmlUrl || null;
      this.state.notes = release.notes || null;
      this.state.publishedAt = release.publishedAt || null;

      if (!isNewerVersion(release.version, this.currentVersion)) {
        // Remember the release so download() can say "already up to date".
        this.latest = release;
        this.state.status = 'up-to-date';
        this.state.error = null;
        return;
      }
      if (!release.signatureUrl) {
        throw new UpdateError('The latest Lilt release has no signed update manifest.');
      }

      this.latest = release;
      this.state.status = 'available';
      this.state.error = null;
      this.state.ready = false;
      this.log?.info(`Lilt ${release.version} is available (running ${this.currentVersion}).`);
    } catch (error) {
      const message =
        error instanceof UpdateError
          ? error.message
          : "Couldn't reach GitHub to check for updates. Check your internet connection and try again.";
      this.state.checkedAt = checkedAt;
      this.state.progress = null;
      const hasNewer = Boolean(this.latest && isNewerVersion(this.latest.version, this.currentVersion));
      if (!hasNewer) {
        this.latest = null;
        this.state.status = 'error';
        this.state.latestVersion = null;
        this.state.releaseName = null;
        this.state.releaseUrl = null;
        this.state.notes = null;
        this.state.publishedAt = null;
      } else if (manual) {
        this.state.status = 'available';
      }
      this.state.error = message;
      if (manual) this.log?.warn(`Update check failed: ${message}`);
    }
  }

  /** Download and verify the newer Lilt.exe. Does not install or restart anything. */
  async download(): Promise<UpdateState> {
    if (!this.canInstall) {
      throw new UserError('Automatic updates are not available on Linux yet. Download the latest release from GitHub.');
    }
    if (this.downloadPromise) {
      await this.downloadPromise;
      return this.getState();
    }
    if (this.state.ready) return this.getState();
    const release = this.latest;
    if (!release) throw new UserError('Check for updates first, then try again.');
    if (!isNewerVersion(release.version, this.currentVersion)) {
      throw new UserError('Lilt is already up to date.');
    }
    const promise = this.runDownload(release).finally(() => {
      this.downloadPromise = null;
    });
    this.downloadPromise = promise;
    await promise;
    return this.getState();
  }

  private async runDownload(release: ReleaseInfo): Promise<void> {
    this.state.status = 'downloading';
    this.state.error = null;
    this.state.progress = 0;
    const safeVersion = release.version.replace(/[^0-9A-Za-z._-]/g, '');
    const finalPath = join(this.downloadDir, `Lilt-${safeVersion}.exe`);
    const partPath = `${finalPath}.part`;
    try {
      mkdirSync(this.downloadDir, { recursive: true });
      try {
        rmSync(partPath, { force: true });
      } catch {
        // Overwritten below.
      }

      const sumsResponse = await this.fetchImpl(release.checksumUrl, {
        headers: { 'User-Agent': 'Lilt-Update-Checker' },
        signal: AbortSignal.timeout(UPDATE_TIMEOUT_MS),
      });
      if (!sumsResponse.ok) {
        await sumsResponse.body?.cancel().catch(() => {});
        throw new UpdateError('The update checksum could not be downloaded. Try again in a moment.');
      }
      const sumsText = await sumsResponse.text();
      if (!release.signatureUrl) {
        throw new UpdateError('The latest Lilt release has no signed update manifest.');
      }
      const signatureResponse = await this.fetchImpl(release.signatureUrl, {
        headers: { 'User-Agent': 'Lilt-Update-Checker' },
        signal: AbortSignal.timeout(UPDATE_TIMEOUT_MS),
      });
      if (!signatureResponse.ok) {
        await signatureResponse.body?.cancel().catch(() => {});
        throw new UpdateError('The update signature file could not be downloaded. Try again in a moment.');
      }
      const signatureText = await signatureResponse.text();
      if (!verifyUpdateSignature(sumsText, signatureText, this.publicKeyPem, this.signingKeyId)) {
        throw new UpdateError('The update could not be verified as coming from Lilt. Nothing was changed; please try again.');
      }
      const expected = parseChecksum(sumsText);
      if (!expected) throw new UpdateError('The update checksum file was not in the expected format.');

      const response = await this.fetchImpl(release.exeUrl, {
        headers: { 'User-Agent': 'Lilt-Update-Checker' },
        signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
        redirect: 'follow',
      });
      if (!response.ok || !response.body) {
        await response.body?.cancel().catch(() => {});
        throw new UpdateError(`The update download failed (HTTP ${response.status}). Please try again.`);
      }
      const totalHeader = Number(response.headers.get('content-length'));
      const total = Number.isFinite(totalHeader) && totalHeader > 0 ? totalHeader : release.exeSize ?? 0;
      const hash = createHash('sha256');
      let received = 0;
      const progressMeter = new Transform({
        transform: (chunk: Buffer, _encoding, callback) => {
          hash.update(chunk);
          received += chunk.length;
          if (total > 0) {
            // Keep the last percent for "verified and ready".
            this.state.progress = Math.min(99, Math.round((received / total) * 100));
          }
          callback(null, chunk);
        },
      });
      const body = response.body as Parameters<typeof Readable.fromWeb>[0];
      await pipeline(Readable.fromWeb(body), progressMeter, createWriteStream(partPath, { mode: 0o644 }));
      const actual = hash.digest('hex');
      if (actual !== expected) {
        throw new UpdateError('The downloaded update did not match its checksum. Nothing was changed; please try again.');
      }
      if (statSync(partPath).size < 1_000_000) {
        throw new UpdateError('The downloaded update was unexpectedly small. Nothing was changed; please try again.');
      }
      if (existsSync(finalPath)) {
        try {
          rmSync(finalPath, { force: true });
        } catch {
          // renameSync below reports a useful failure if it is still locked.
        }
      }
      renameSync(partPath, finalPath);
      this.readyVersion = release.version;
      this.readyFile = finalPath;
      this.readySha = actual;
      this.state.status = 'ready';
      this.state.ready = true;
      this.state.progress = 100;
      this.state.error = null;
      this.log?.info(`Lilt ${release.version} downloaded and verified. Ready to install.`);
    } catch (error) {
      try {
        rmSync(partPath, { force: true });
      } catch {
        // Best effort.
      }
      const message =
        error instanceof UpdateError
          ? error.message
          : "The update couldn't be downloaded. Check your internet connection and try again.";
      this.state.status = 'error';
      this.state.error = message;
      this.state.progress = null;
      this.state.ready = false;
      this.log?.warn(`Update download failed: ${message}`);
      throw new UserError(message);
    }
  }

  /** Ask the desktop host to install the verified file and restart Lilt. */
  requestInstall(): UpdateState {
    if (this.installRequested) return this.getState();
    if (this.state.status !== 'ready' || !this.readyFile || !this.readyVersion) {
      throw new UserError('Download the update first, then install it.');
    }
    if (!existsSync(this.readyFile)) {
      this.state.status = 'available';
      this.state.ready = false;
      this.state.error = 'The downloaded update is no longer there. Download it again.';
      throw new UserError(this.state.error);
    }
    this.installRequested = true;
    this.state.status = 'installing';
    this.state.error = null;
    this.state.progress = null;
    this.log?.info(`Installing Lilt ${this.readyVersion}; Lilt will restart on the new version.`);
    return this.getState();
  }
}
