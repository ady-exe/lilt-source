import { spawn } from 'node:child_process';
import { accessSync, constants, existsSync } from 'node:fs';
import net from 'node:net';
import { delimiter, join } from 'node:path';
import { findLinuxMediaHelper } from './local/player.ts';
import { defaultPipePrefixes } from './presence/discord.ts';
import { defaultBackupDir, defaultDataDir } from './store.ts';
import { StartupSetting } from './startup.ts';
import { APP_VERSION } from './version.ts';

export type DoctorStatus = 'ok' | 'warn' | 'error';

export interface DoctorCheck {
  status: DoctorStatus;
  label: string;
  detail: string;
}

export function formatDoctorReport(
  checks: DoctorCheck[],
  version: string = APP_VERSION,
  platform: string = process.platform,
  dataDir: string = defaultDataDir(),
): string {
  const lines = [`Lilt ${version} doctor (${platform})`, ''];
  for (const check of checks) {
    lines.push(`[${check.status}] ${check.label}: ${check.detail}`);
  }
  lines.push('');
  lines.push(`Data folder: ${dataDir}`);
  lines.push(`Backup folder: ${defaultBackupDir()}`);
  return lines.join('\n');
}

export function doctorExitCode(checks: DoctorCheck[]): number {
  return checks.some((check) => check.status === 'error') ? 1 : 0;
}

function hasCommand(command: string): string | null {
  const path = process.env.PATH || '';
  for (const directory of path.split(delimiter)) {
    if (!directory) continue;
    const candidate = join(directory, command);
    try {
      accessSync(candidate, constants.X_OK);
      return candidate;
    } catch {
      // keep looking
    }
  }
  return null;
}

function probeSocket(path: string, timeoutMs = 250): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false;
    const socket = net.createConnection(path);
    const finish = (connected: boolean): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.removeAllListeners();
      socket.on('error', () => {});
      socket.destroy();
      resolve(connected);
    };
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
    const timer = setTimeout(() => finish(false), timeoutMs);
  });
}

async function checkDiscordIpc(): Promise<DoctorCheck> {
  if (process.platform === 'win32') {
    return {
      status: 'warn',
      label: 'Discord IPC',
      detail: 'Open the Discord desktop app; the Windows desktop host connects to its local pipe.',
    };
  }
  const prefixes = defaultPipePrefixes();
  for (const prefix of prefixes) {
    for (let index = 0; index < 10; index++) {
      const path = `${prefix}${index}`;
      if (await probeSocket(path)) {
        return { status: 'ok', label: 'Discord IPC', detail: `connected socket at ${path}` };
      }
    }
  }
  return {
    status: 'warn',
    label: 'Discord IPC',
    detail: `no Discord socket found (checked ${prefixes.length} paths including native, Flatpak and Snap locations); open the Discord desktop app`,
  };
}

function checkLinuxSessionBus(): DoctorCheck {
  const address = process.env.DBUS_SESSION_BUS_ADDRESS;
  if (address) return { status: 'ok', label: 'D-Bus session', detail: address };
  const uid = typeof process.getuid === 'function' ? process.getuid() : null;
  if (uid !== null && existsSync(`/run/user/${uid}/bus`)) {
    return { status: 'ok', label: 'D-Bus session', detail: `/run/user/${uid}/bus` };
  }
  return {
    status: 'error',
    label: 'D-Bus session',
    detail: 'no session bus address; run Lilt inside a graphical login session',
  };
}

function probeMpris(helperPath: string): Promise<DoctorCheck> {
  return new Promise((resolve) => {
    let settled = false;
    let buffer = '';
    // Keep stdin open: the helper treats EOF on stdin as "the app went away".
    const child = spawn(helperPath, ['--poll', '150'], { stdio: ['pipe', 'pipe', 'pipe'] });
    const finish = (check: DoctorCheck): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.stdout?.removeAllListeners();
      child.removeAllListeners();
      try {
        child.stdin?.end();
      } catch {
        // already closed
      }
      try {
        child.kill('SIGTERM');
      } catch {
        // already gone
      }
      resolve(check);
    };
    const timer = setTimeout(() => {
      finish({ status: 'warn', label: 'Spotify MPRIS', detail: 'timed out waiting for an MPRIS sample' });
    }, 3000);
    child.stdout?.setEncoding('utf8');
    child.stdout?.on('data', (chunk: string) => {
      buffer += chunk;
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        const text = line.trim();
        if (!text) continue;
        let raw: unknown;
        try {
          raw = JSON.parse(text);
        } catch {
          continue;
        }
        if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) continue;
        const record = raw as Record<string, unknown>;
        if (record.ok === false) {
          finish({
            status: 'error',
            label: 'Spotify MPRIS',
            detail: typeof record.error === 'string' ? record.error : 'MPRIS lookup failed',
          });
          return;
        }
        if (record.ready === true) continue;
        if (record.found === true) {
          const status = typeof record.status === 'string' ? record.status : 'unknown';
          finish({
            status: 'ok',
            label: 'Spotify MPRIS',
            detail: `${String(record.title ?? '')} — ${String(record.artist ?? '')} (${status})`,
          });
          return;
        }
        finish({
          status: 'warn',
          label: 'Spotify MPRIS',
          detail: 'no Spotify MPRIS session found; open the Spotify desktop app and play a song',
        });
        return;
      }
    });
    child.on('error', (error: Error) => {
      finish({ status: 'error', label: 'Spotify MPRIS', detail: `could not start helper: ${error.message}` });
    });
    child.on('exit', (code: number | null) => {
      finish({ status: 'error', label: 'Spotify MPRIS', detail: `helper exited (${code ?? 'unknown'}) before a sample` });
    });
  });
}

/** Print and return a diagnostic report; exit code 0 unless a hard error is found. */
export async function runDoctor(): Promise<number> {
  const checks: DoctorCheck[] = [];
  checks.push({
    status: 'ok',
    label: 'Platform',
    detail: `${process.platform} (${process.arch})`,
  });
  if (process.platform === 'linux') {
    const helper = findLinuxMediaHelper();
    checks.push(
      helper
        ? { status: 'ok', label: 'Linux media helper', detail: helper }
        : {
            status: 'error',
            label: 'Linux media helper',
            detail: 'lilt-media not found; run from the release package or build it with "npm run build:linux-media"',
          },
    );
    const bus = checkLinuxSessionBus();
    checks.push(bus);
    if (helper && bus.status === 'ok') {
      checks.push(await probeMpris(helper));
    } else {
      checks.push({ status: 'warn', label: 'Spotify MPRIS', detail: 'skipped until the helper and D-Bus session are available' });
    }
    checks.push(await checkDiscordIpc());
    const opener = hasCommand('xdg-open');
    checks.push(
      opener
        ? { status: 'ok', label: 'Browser opener', detail: opener }
        : { status: 'warn', label: 'Browser opener', detail: 'xdg-open not found; open the dashboard URL manually' },
    );
    const startup = new StartupSetting();
    const status = startup.getStatus();
    checks.push({
      status: status.available ? 'ok' : 'warn',
      label: 'Start with Linux',
      detail: status.available ? (status.enabled ? 'enabled' : 'available, currently off') : 'not available (launch through the installed lilt launcher)',
    });
  } else {
    checks.push(await checkDiscordIpc());
    checks.push({
      status: 'warn',
      label: 'Playback',
      detail: process.platform === 'win32' ? 'use the Windows desktop host to check the SMTC helper' : 'playback is only supported on Windows and Linux',
    });
  }
  console.log(formatDoctorReport(checks));
  return doctorExitCode(checks);
}
