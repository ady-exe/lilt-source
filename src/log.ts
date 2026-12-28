import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export type LogLevel = 'info' | 'warn' | 'error';

/** One line of the local log, as shown in the dashboard's diagnostics panel. */
export interface LogEntry {
  /** Epoch milliseconds when the line was written. */
  at: number;
  level: LogLevel;
  message: string;
}

export interface Log {
  info(message: string): void;
  warn(message: string): void;
  error(message: string, error?: unknown): void;
  /** The newest entries, newest first. */
  recent?(limit?: number): LogEntry[];
  /** Empty the local log file and the in-memory recent list. */
  clear?(): void;
}

const MAX_LOG_BYTES = 512 * 1024;
const RING_LIMIT = 200;
const LINE_PATTERN = /^(\d{4}-\d{2}-\d{2}T\S+)\s+(INFO|WARN|ERROR)\s+(.*)$/;

/**
 * A tiny logger that writes to the console and to a single rotating file.
 * It also keeps the newest lines in memory so the dashboard can show recent
 * activity without reading the file on every poll.
 */
export class Logger implements Log {
  private readonly filePath: string | null;
  private readonly quiet: boolean;
  private readonly ring: LogEntry[] = [];

  constructor(filePath: string | null = null, quiet = false) {
    this.filePath = filePath;
    this.quiet = quiet;
    if (filePath) {
      this.prepareFile(filePath);
      this.seedRing(filePath);
    }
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

  recent(limit = 20): LogEntry[] {
    const count = Math.max(0, Math.min(RING_LIMIT, Math.floor(limit)));
    if (count === 0) return [];
    return this.ring.slice(-count).reverse().map((entry) => ({ ...entry }));
  }

  clear(): void {
    this.ring.length = 0;
    if (!this.filePath) return;
    try {
      writeFileSync(this.filePath, '', 'utf8');
      rmSync(`${this.filePath}.old`, { force: true });
    } catch {
      // Clearing the log must never take the app down.
    }
  }

  private write(level: 'INFO' | 'WARN' | 'ERROR', message: string): void {
    const at = Date.now();
    const line = `${new Date(at).toISOString()} ${level.padEnd(5)} ${message}`;
    if (!this.quiet) {
      if (level === 'ERROR') console.error(line);
      else if (level === 'WARN') console.warn(line);
      else console.log(line);
    }
    this.ring.push({ at, level: level.toLowerCase() as LogLevel, message });
    if (this.ring.length > RING_LIMIT) this.ring.splice(0, this.ring.length - RING_LIMIT);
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

  /** Load the end of an existing log so recent activity survives a restart. */
  private seedRing(filePath: string): void {
    try {
      if (!existsSync(filePath)) return;
      const text = readFileSync(filePath, 'utf8');
      const lines = text.split(/\r?\n/).filter((line) => line.trim().length > 0).slice(-RING_LIMIT);
      for (const line of lines) {
        const match = LINE_PATTERN.exec(line);
        if (!match) continue;
        const parsed = Date.parse(match[1] ?? '');
        this.ring.push({
          at: Number.isFinite(parsed) ? parsed : 0,
          level: (match[2] ?? 'INFO').toLowerCase() as LogLevel,
          message: match[3] ?? '',
        });
      }
    } catch {
      // An unreadable log simply starts a fresh in-memory list.
    }
  }
}

/** For tests: swallows every message. */
export const silentLog: Log = {
  info() {},
  warn() {},
  error() {},
  recent() {
    return [];
  },
  clear() {},
};
