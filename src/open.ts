import { spawn } from 'node:child_process';

/** Open a URL in the user's default browser. Best effort: failures are ignored. */
export function openInBrowser(url: string): void {
  try {
    let command: string;
    let args: string[];

    if (process.platform === 'win32') {
      command = 'cmd.exe';
      // The empty argument is the window title `start` expects before the URL.
      args = ['/d', '/s', '/c', 'start', '', url];
    } else if (process.platform === 'darwin') {
      command = 'open';
      args = [url];
    } else {
      command = 'xdg-open';
      args = [url];
    }

    const child = spawn(command, args, {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    });
    child.on('error', () => {});
    child.unref();
  } catch {
    // Opening the browser is only a convenience.
  }
}
