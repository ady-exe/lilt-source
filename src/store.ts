import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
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
 * Safety copies live outside the main data folder and outside the app's
 * install folder, so removing or updating Lilt.exe, clearing %APPDATA%\Lilt
 * by accident, or an uninstall that wipes app data still leaves a restore
 * point for settings and statistics.
 */
export function defaultBackupDir(): string {
  if (process.env.LILT_BACKUP_DIR) return resolve(process.env.LILT_BACKUP_DIR);
  if (process.platform === 'win32') {
    const profile = process.env.USERPROFILE || homedir();
    return join(profile, 'Documents', 'Lilt Backups');
  }
  if (process.platform === 'darwin') {
    return join(homedir(), 'Library', 'Application Support', 'Lilt Backups');
  }
  const configHome = process.env.XDG_CONFIG_HOME || join(homedir(), '.config');
  return join(configHome, 'lilt-backups');
}

/**
 * Everything Lilt saves lives in one folder that belongs to the user, not to a
 * particular Lilt.exe: settings, statistics, log and the data-format marker.
 * Replacing the executable never touches it.
 */
export class Store {
  readonly dir: string;
  readonly backupDir: string;
  readonly configPath: string;
  readonly configBackupPath: string;
  readonly configMirrorPath: string;
  readonly configPreviousMirrorPath: string;
  readonly logPath: string;
  readonly hostLogPath: string;
  readonly statsPath: string;
  readonly dataVersionPath: string;

  constructor(dir: string = defaultDataDir(), backupDir?: string) {
    this.dir = dir;
    // An explicit data folder (tests, development instances) keeps its
    // safety copies beside it; only the normal per-user folder uses Documents.
    let mirrored: string;
    if (backupDir) mirrored = backupDir;
    else if (process.env.LILT_BACKUP_DIR) mirrored = resolve(process.env.LILT_BACKUP_DIR);
    else if (dir !== defaultDataDir()) mirrored = join(dir, 'backups');
    else mirrored = defaultBackupDir();
    this.backupDir = mirrored;
    this.configPath = join(dir, 'config.json');
    this.configBackupPath = join(dir, 'config.json.bak');
    this.configMirrorPath = join(mirrored, 'config.json');
    this.configPreviousMirrorPath = join(mirrored, 'config.prev.json');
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
    // Newest first: the main file, the latest mirror, the previous local copy,
    // and finally the previous mirror.
    const candidates: string[] = [this.configPath, this.configMirrorPath, this.configBackupPath, this.configPreviousMirrorPath];
    for (let index = 0; index < candidates.length; index++) {
      const candidate = candidates[index];
      if (!candidate || !existsSync(candidate)) continue;
      try {
        const parsed = JSON.parse(readFileSync(candidate, 'utf8')) as unknown;
        if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) continue;
        const config = normalizeConfig(parsed);
        // A missing or damaged main config is healed from the newest good copy.
        if (index > 0) {
          try {
            this.writeJson(this.configPath, config, 0o644);
          } catch {
            // Reading still works even if the data folder is read-only.
          }
        }
        return config;
      } catch {
        // Try the next copy.
      }
    }
    return normalizeConfig(null);
  }

  saveConfig(config: AppConfig): void {
    // Keep the previous config first, both next to the main file and in the
    // separate backup folder, then write the new one atomically.
    try {
      if (existsSync(this.configPath)) {
        copyFileSync(this.configPath, this.configBackupPath);
      }
    } catch {
      // A failed safety copy must never stop saving settings.
    }
    this.writeJson(this.configPath, config, 0o644);
    this.mirrorConfig(config);
  }

  /**
   * Remove older safety copies after "Reset everything", so a reset also
   * forgets the previous Application ID and settings for good.
   */
  clearConfigHistory(): void {
    for (const path of [this.configBackupPath, this.configPreviousMirrorPath]) {
      try {
        rmSync(path, { force: true });
      } catch {
        // Best effort.
      }
    }
  }

  private mirrorConfig(config: AppConfig): void {
    try {
      mkdirSync(this.backupDir, { recursive: true });
      if (existsSync(this.configMirrorPath)) {
        try {
          copyFileSync(this.configMirrorPath, this.configPreviousMirrorPath);
        } catch {
          // The previous mirror is only a convenience.
        }
      }
      const temporary = `${this.configMirrorPath}.tmp`;
      writeFileSync(temporary, JSON.stringify(config, null, 2) + '\n', { encoding: 'utf8', mode: 0o644 });
      renameSync(temporary, this.configMirrorPath);
    } catch {
      // Backups are best effort; the main config was already saved.
    }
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
