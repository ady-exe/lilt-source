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

/**
 * Everything Lilt saves lives in one folder that belongs to the user, not to a
 * particular Lilt.exe: settings, statistics, log and the data-format marker.
 * Replacing the executable never touches it.
 */
export class Store {
  readonly dir: string;
  readonly configPath: string;
  readonly logPath: string;
  readonly hostLogPath: string;
  readonly statsPath: string;
  readonly dataVersionPath: string;

  constructor(dir: string = defaultDataDir()) {
    this.dir = dir;
    this.configPath = join(dir, 'config.json');
    this.logPath = join(dir, 'lilt.log');
    this.hostLogPath = join(dir, 'host.log');
    this.statsPath = join(dir, 'statistics.db');
    this.dataVersionPath = join(dir, 'data-version.json');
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

  /** Best-effort removal of the desktop window's own log (used by Clear logs). */
  clearHostLog(): void {
    for (const name of ['host.log', 'host.log.old']) {
      try {
        rmSync(join(this.dir, name), { force: true });
      } catch {
        // If the desktop host is writing at this moment the file stays; it is tiny.
      }
    }
  }

  /**
   * Record the schema of the saved data so an older Lilt can tell that a newer
   * version has since written a format it may not understand. Best-effort: a
   * failure here never stops Lilt.
   */
  ensureDataVersion(statisticsSchema: number): void {
    try {
      const current = JSON.parse(readFileSync(this.dataVersionPath, 'utf8')) as { statisticsSchema?: unknown };
      if (current && current.statisticsSchema === statisticsSchema) return;
    } catch {
      // Missing or unreadable: write a fresh marker below.
    }
    try {
      this.writeJson(this.dataVersionPath, { statisticsSchema }, 0o644);
    } catch {
      // The marker is informational only.
    }
  }

  private writeJson(path: string, value: unknown, mode: number): void {
    mkdirSync(this.dir, { recursive: true });
    const temporary = `${path}.tmp`;
    writeFileSync(temporary, JSON.stringify(value, null, 2) + '\n', { encoding: 'utf8', mode });
    renameSync(temporary, path);
  }
}
