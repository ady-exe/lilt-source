import { appendFileSync, existsSync, mkdirSync, renameSync, statSync } from 'node:fs';
import { dirname } from 'node:path';

export interface Log {
  info(message: string): void;
  warn(message: string): void;
  error(message: string, error?: unknown): void;
}

const MAX_LOG_BYTES = 512 * 1024;

/** A tiny logger that writes to the console and to a single rotating file. */
export class Logger implements Log {
  private readonly filePath: string | null;
  private readonly quiet: boolean;

  constructor(filePath: string | null = null, quiet = false) {
    this.filePath = filePath;
    this.quiet = quiet;
    if (filePath) this.prepareFile(filePath);
  }

  info(message: string): void {
    this.write('INFO', message);
  }

  warn(message: string): void {
    this.write('WARN', message);
  }

  error(message: string, error?: unknown): void {
    const detail = error instanceof Error ? `${message}: ${error.message}` : message;
    this.write('ERROR', detail);
    if (!this.quiet && error instanceof Error && error.stack) console.error(error.stack);
  }

  private write(level: string, message: string): void {
    const line = `${new Date().toISOString()} ${level.padEnd(5)} ${message}`;
    if (!this.quiet) {
      if (level === 'ERROR') console.error(line);
      else if (level === 'WARN') console.warn(line);
      else console.log(line);
    }
    if (!this.filePath) return;
    try {
      appendFileSync(this.filePath, line + '\n', 'utf8');
    } catch {
      // Logging must never take the app down.
    }
  }

  private prepareFile(filePath: string): void {
    try {
      mkdirSync(dirname(filePath), { recursive: true });
      if (existsSync(filePath) && statSync(filePath).size > MAX_LOG_BYTES) {
        renameSync(filePath, `${filePath}.old`);
      }
    } catch {
      // If the file cannot be prepared, keep logging to the console only.
    }
  }
}

/** For tests: swallows every message. */
export const silentLog: Log = {
  info() {},
  warn() {},
  error() {},
};
