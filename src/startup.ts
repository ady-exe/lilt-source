import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { isSea } from 'node:sea';
import { UserError } from './errors.ts';

const RUN_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
const VALUE_NAME = 'Lilt';

export interface StartupStatus {
  /** True when the app can manage an autostart entry on this platform. */
  available: boolean;
  enabled: boolean;
}

export interface StartupSettingOptions {
  exePath?: string;
  available?: boolean;
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  homeDir?: string;
  /** Override the Linux autostart .desktop path (tests). */
  autostartPath?: string;
}

/**
 * Reads and changes the per-user autostart entry: the Windows Run registry
 * value or, on Linux, an XDG autostart .desktop file. The native host (Windows)
 * owns the registry key; on Linux the service can write the desktop file
 * itself because the packaged launcher knows its executable path.
 */
export class StartupSetting {
  private readonly exePath: string;
  private readonly available: boolean;
  private readonly platform: NodeJS.Platform;
  private readonly autostartPath: string;
  private cachedAt = 0;
  private cached: StartupStatus = { available: false, enabled: false };

  constructor(options: StartupSettingOptions = {}) {
    this.platform = options.platform ?? process.platform;
    const env = options.env ?? process.env;
    const home = options.homeDir ?? homedir();
    let defaultExe = '';
    if (this.platform === 'win32') {
      defaultExe = env.LILT_EXE_PATH ?? '';
    } else if (this.platform === 'linux') {
      defaultExe = env.LILT_EXE_PATH ?? '';
      if (!defaultExe && isSea()) defaultExe = process.execPath;
    }
    this.exePath = options.exePath ?? defaultExe;
    this.available =
      options.available ??
      (this.platform === 'win32'
        ? env.LILT_DESKTOP_HOST === '1' && this.exePath.length > 0
        : this.platform === 'linux' && this.exePath.length > 0);
    const configHome = env.XDG_CONFIG_HOME || join(home, '.config');
    this.autostartPath = options.autostartPath ?? join(configHome, 'autostart', 'lilt.desktop');
  }

  getStatus(force = false): StartupStatus {
    if (!this.available) return { available: false, enabled: false };
    const now = Date.now();
    if (!force && now - this.cachedAt < 10_000) return { ...this.cached };
    this.cached = { available: true, enabled: this.readEnabled() };
    this.cachedAt = now;
    return { ...this.cached };
  }

  setEnabled(enabled: boolean): StartupStatus {
    if (!this.available) {
      throw new UserError(
        this.platform === 'linux'
          ? 'Start at login is available in the installed Linux app.'
          : 'Start with Windows is available in the Lilt desktop app.',
      );
    }
    if (this.platform === 'linux') {
      try {
        this.setLinuxAutostart(enabled);
      } catch {
        throw new UserError('Could not update the Linux autostart entry for this user.');
      }
    } else {
      try {
        // The host handles --startup itself before its single-instance check, so
        // this works even while Lilt is already running.
        execFileSync(this.exePath, ['--startup', enabled ? 'on' : 'off'], {
          windowsHide: true,
          timeout: 8000,
          stdio: 'ignore',
        });
      } catch {
        throw new UserError('Could not update the Windows startup entry for this user.');
      }
    }
    this.cachedAt = 0;
    const status = this.getStatus(true);
    if (status.enabled !== enabled) {
      throw new UserError(
        this.platform === 'linux'
          ? 'Could not update the Linux autostart entry for this user.'
          : 'Could not update the Windows startup entry for this user.',
      );
    }
    return status;
  }

  private readEnabled(): boolean {
    if (this.platform === 'linux') {
      try {
        const content = readFileSync(this.autostartPath, 'utf8');
        if (/^\s*Hidden\s*=\s*true\s*$/im.test(content)) return false;
        if (/^\s*X-GNOME-Autostart-enabled\s*=\s*false\s*$/im.test(content)) return false;
        return /^\s*Exec\s*=/m.test(content);
      } catch {
        return false;
      }
    }
    try {
      execFileSync('reg.exe', ['query', RUN_KEY, '/v', VALUE_NAME], {
        windowsHide: true,
        timeout: 4000,
        stdio: 'ignore',
      });
      return true;
    } catch {
      return false;
    }
  }

  private setLinuxAutostart(enabled: boolean): void {
    if (!enabled) {
      if (existsSync(this.autostartPath)) rmSync(this.autostartPath, { force: true });
      return;
    }
    const directory = dirname(this.autostartPath);
    mkdirSync(directory, { recursive: true });
    // Desktop Entry spec: quote arguments containing spaces and escape
    // backslash, double quote, backtick, dollar and percent signs.
    const escaped = this.exePath.replace(/([\\"`$])/g, '\\$1').replace(/%/g, '%%');
    const entry = [
      '[Desktop Entry]',
      'Type=Application',
      'Version=1.0',
      'Name=Lilt',
      "Comment=Show the Spotify lyric you're hearing as your Discord status",
      `Exec="${escaped}" --no-open`,
      'Icon=lilt',
      'Terminal=false',
      'NoDisplay=true',
      'X-GNOME-Autostart-enabled=true',
      '',
    ].join('\n');
    const temporary = `${this.autostartPath}.tmp`;
    writeFileSync(temporary, entry, { encoding: 'utf8', mode: 0o644 });
    renameSync(temporary, this.autostartPath);
  }
}
