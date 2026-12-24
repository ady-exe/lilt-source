import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { normalizeConfig, type AppConfig } from './config.ts';

export interface SpotifyTokens {
  refreshToken: string;
  accessToken: string;
  /** Unix time in milliseconds when the access token stops being valid. */
  expiresAt: number;
  scope: string;
}

export function defaultDataDir(): string {
  if (process.env.LILT_DATA_DIR) return resolve(process.env.LILT_DATA_DIR);
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA || join(homedir(), 'AppData', 'Roaming');
    return join(appData, 'Lilt');
  }
  if (process.platform === 'darwin') {
    return join(homedir(), 'Library', 'Application Support', 'Lilt');
  }
  const configHome = process.env.XDG_CONFIG_HOME || join(homedir(), '.config');
  return join(configHome, 'lilt');
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseTokens(raw: unknown): SpotifyTokens | null {
  if (!isRecord(raw)) return null;
  const { refreshToken, accessToken, expiresAt, scope } = raw;
  if (typeof refreshToken !== 'string' || refreshToken.length === 0) return null;
  if (typeof accessToken !== 'string') return null;
  if (typeof expiresAt !== 'number' || !Number.isFinite(expiresAt)) return null;
  return {
    refreshToken,
    accessToken,
    expiresAt,
    scope: typeof scope === 'string' ? scope : '',
  };
}

/** Everything Lilt saves lives in one folder: settings, tokens and the log. */
export class Store {
  readonly dir: string;
  readonly configPath: string;
  readonly tokensPath: string;
  readonly logPath: string;

  constructor(dir: string = defaultDataDir()) {
    this.dir = dir;
    this.configPath = join(dir, 'config.json');
    this.tokensPath = join(dir, 'secrets.json');
    this.logPath = join(dir, 'lilt.log');
    mkdirSync(dir, { recursive: true });
  }

  loadConfig(): AppConfig {
    try {
      return normalizeConfig(JSON.parse(readFileSync(this.configPath, 'utf8')));
    } catch {
      return normalizeConfig(null);
    }
  }

  saveConfig(config: AppConfig): void {
    this.writeJson(this.configPath, config, 0o644);
  }

  loadTokens(): SpotifyTokens | null {
    try {
      return parseTokens(JSON.parse(readFileSync(this.tokensPath, 'utf8')));
    } catch {
      return null;
    }
  }

  saveTokens(tokens: SpotifyTokens): void {
    this.writeJson(this.tokensPath, tokens, 0o600);
  }

  clearTokens(): void {
    try {
      if (existsSync(this.tokensPath)) this.writeJson(this.tokensPath, {}, 0o600);
    } catch {
      // Nothing else to do: the next load will simply find no usable token.
    }
  }

  private writeJson(path: string, value: unknown, mode: number): void {
    mkdirSync(this.dir, { recursive: true });
    const temporary = `${path}.tmp`;
    writeFileSync(temporary, JSON.stringify(value, null, 2) + '\n', { encoding: 'utf8', mode });
    renameSync(temporary, path);
  }
}
