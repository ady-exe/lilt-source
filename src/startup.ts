import { execFileSync } from 'node:child_process';
import { UserError } from './errors.ts';

const RUN_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
const VALUE_NAME = 'Lilt';

export interface StartupStatus {
  /** True when the desktop app is hosting this service and can change the entry. */
  available: boolean;
  enabled: boolean;
}

/**
 * Reads and changes the per-user "Start with Windows" entry, the same value
 * the tray menu uses. The registry is the single source of truth, so changing
 * it here and toggling it in the tray always agree.
 */
export class StartupSetting {
  private readonly exePath: string;
  private readonly available: boolean;
  private cachedAt = 0;
  private cached: StartupStatus = { available: false, enabled: false };

  constructor(options: { exePath?: string; available?: boolean } = {}) {
    this.exePath = options.exePath ?? (process.platform === 'win32' ? process.env.LILT_EXE_PATH ?? '' : '');
    this.available =
      options.available ??
      (process.platform === 'win32' && process.env.LILT_DESKTOP_HOST === '1' && this.exePath.length > 0);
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
      throw new UserError('Start with Windows is available in the Lilt desktop app.');
    }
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
    this.cachedAt = 0;
    const status = this.getStatus(true);
    if (status.enabled !== enabled) {
      throw new UserError('Could not update the Windows startup entry for this user.');
    }
    return status;
  }

  private readEnabled(): boolean {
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
}
