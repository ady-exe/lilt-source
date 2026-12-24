import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { normalizeConfig, type AppConfig } from './config.ts';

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

/** Everything Lilt saves lives in one folder: settings and the log. */
export class Store {
  readonly dir: string;
  readonly configPath: string;
  readonly logPath: string;

  constructor(dir: string = defaultDataDir()) {
    this.dir = dir;
    this.configPath = join(dir, 'config.json');
    this.logPath = join(dir, 'lilt.log');
    mkdirSync(dir, { recursive: true });

    // Lilt 1.0 kept Spotify login tokens here. Local playback needs no
    // Spotify account, so remove any leftover file for good.
    try {
      rmSync(join(dir, 'secrets.json'), { force: true });
    } catch {
      // A file that cannot be removed is harmless: nothing reads it anymore.
    }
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

  private writeJson(path: string, value: unknown, mode: number): void {
    mkdirSync(this.dir, { recursive: true });
    const temporary = `${path}.tmp`;
    writeFileSync(temporary, JSON.stringify(value, null, 2) + '\n', { encoding: 'utf8', mode });
    renameSync(temporary, path);
  }
}
