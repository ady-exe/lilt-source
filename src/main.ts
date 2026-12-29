import logoSvg from '../assets/icon.svg';
import { LiltApp, resolveDashboardPort } from './app.ts';
import { Logger } from './log.ts';
import { openInBrowser } from './open.ts';
import { isProcessAlive } from './parent.ts';
import { probeRunningLilt } from './server/server.ts';
import { Store } from './store.ts';
import dashboardCss from './ui/dashboard.css';
import dashboardHtml from './ui/dashboard.html';
import dashboardJs from './ui/dashboard.js';
import { APP_VERSION } from './version.ts';

const DASHBOARD_ASSETS = {
  html: dashboardHtml.replaceAll('__APP_VERSION__', APP_VERSION),
  css: dashboardCss,
  js: dashboardJs,
  logo: logoSvg,
};

function shouldOpenBrowser(): boolean {
  return !process.argv.includes('--no-open') && process.env.LILT_NO_OPEN !== '1';
}

function printBanner(dashboardUrl: string, dataDir: string): void {
  console.log('');
  console.log(`  Lilt ${APP_VERSION} — the lyric you're hearing, on your Discord status`);
  console.log('');
  console.log(`  Dashboard   ${dashboardUrl}`);
  console.log(`  Data        ${dataDir}`);
  console.log('  Keep this window open while you listen. Press Ctrl+C to stop.');
  console.log('');
}

async function main(): Promise<void> {
  const store = new Store();
  const logger = new Logger(store.logPath);

  let app: LiltApp | null = null;
  let stopping = false;
  const shutdown = (exitCode = 0): void => {
    if (stopping) return;
    stopping = true;
    const finish = (): void => process.exit(exitCode);
    if (!app) {
      finish();
      return;
    }
    void app.stop().finally(finish);
  };

  process.on('unhandledRejection', (reason) => {
    logger.error('Unexpected error', reason instanceof Error ? reason : String(reason));
  });

  const instance = new LiltApp({
    store,
    log: logger,
    assets: DASHBOARD_ASSETS,
    onQuitRequested: () => shutdown(0),
  });
  app = instance;

  try {
    await instance.start();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EADDRINUSE') {
      const port = resolveDashboardPort();
      const url = `http://127.0.0.1:${port}`;
      const running = await probeRunningLilt(port);
      if (running) {
        logger.info(`Lilt ${running.version} is already running. Opening ${url}`);
        if (shouldOpenBrowser()) openInBrowser(url);
        return;
      }
      logger.error(
        `Port ${port} is already in use by another program, so Lilt could not start. ` +
          'Close that program, or choose another port with LILT_PORT, for example: ' +
          '$env:LILT_PORT = "43920"; .\\Lilt.exe',
      );
      process.exitCode = 1;
      return;
    }
    logger.error('Lilt could not start', error);
    process.exitCode = 1;
    return;
  }

  printBanner(instance.dashboardUrl, store.dir);
  if (shouldOpenBrowser()) openInBrowser(instance.dashboardUrl);

  // The desktop window launches this process as a child and passes its PID.
  // If that window disappears (even a crash), finish cleanly instead of
  // lingering in the background with no tray icon to reach it.
  const parentPid = Number(process.env.LILT_PARENT_PID);
  if (Number.isInteger(parentPid) && parentPid > 0) {
    const parentTimer = setInterval(() => {
      if (!isProcessAlive(parentPid)) {
        logger.info('The Lilt window closed; stopping the background service.');
        shutdown(0);
      }
    }, 1500);
    parentTimer.unref?.();
  }

  process.on('SIGINT', () => shutdown(0));
  process.on('SIGTERM', () => shutdown(0));
  process.on('SIGBREAK', () => shutdown(0));
}

void main();
