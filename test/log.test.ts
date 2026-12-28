import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { Logger } from '../src/log.ts';

function makeDir(t: TestContext, tag: string): string {
  const dir = mkdtempSync(join(tmpdir(), `lilt-log-${tag}-`));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('Logger writes to its file, keeps recent entries newest first and reloads them after a restart', (t: TestContext) => {
  const dir = makeDir(t, 'core');
  const logPath = join(dir, 'lilt.log');
  const logger = new Logger(logPath, true);

  logger.info('Lilt 1.5.0 is running.');
  logger.warn('Discord desktop app not found.');
  logger.error('Could not save settings', new Error('disk full'));
  logger.info('Last line.');

  const text = readFileSync(logPath, 'utf8');
  const lines = text.trim().split('\n');
  assert.equal(lines.length, 4);
  assert.match(lines[0] ?? '', /^\d{4}-\d{2}-\d{2}T\S+ INFO {2}Lilt 1\.5\.0 is running\.$/);
  assert.match(lines[1] ?? '', / WARN {2}Discord desktop app not found\.$/);
  assert.match(lines[2] ?? '', / ERROR Could not save settings: disk full$/);
  assert.match(lines[3] ?? '', / INFO {2}Last line\.$/);

  const recent = logger.recent(10);
  assert.deepEqual(
    recent.map((entry) => [entry.level, entry.message]),
    [
      ['info', 'Last line.'],
      ['error', 'Could not save settings: disk full'],
      ['warn', 'Discord desktop app not found.'],
      ['info', 'Lilt 1.5.0 is running.'],
    ],
  );
  for (const entry of recent) assert.ok(entry.at > 0 && entry.at <= Date.now());
  assert.equal(logger.recent(2).length, 2);
  assert.equal(logger.recent(2)[0]?.message, 'Last line.');
  assert.deepEqual(logger.recent(0), []);
  assert.deepEqual(logger.recent(-3), []);

  // A fresh Logger (the next launch) seeds its recent list from the file.
  const second = new Logger(logPath, true);
  assert.deepEqual(
    second.recent(10).map((entry) => entry.message),
    recent.map((entry) => entry.message),
  );

  // clear() empties both the file and the in-memory list; logging continues after it.
  second.clear();
  assert.equal(readFileSync(logPath, 'utf8'), '');
  assert.deepEqual(second.recent(), []);
  second.info('After clear.');
  assert.deepEqual(second.recent().map((entry) => entry.message), ['After clear.']);
  assert.match(readFileSync(logPath, 'utf8'), /After clear\.\n$/);
});

test('Logger keeps the newest 200 lines, including when seeding from a long file', (t: TestContext) => {
  const dir = makeDir(t, 'ring');
  const logPath = join(dir, 'lilt.log');
  const logger = new Logger(logPath, true);
  for (let index = 1; index <= 230; index++) logger.info(`Line ${index}`);

  const recent = logger.recent(1000);
  assert.equal(recent.length, 200);
  assert.equal(recent[0]?.message, 'Line 230');
  assert.equal(recent[199]?.message, 'Line 31');

  // Same cap when a restart reads the file back.
  const reopened = new Logger(logPath, true);
  const seeded = reopened.recent(1000);
  assert.equal(seeded.length, 200);
  assert.equal(seeded[0]?.message, 'Line 230');
  assert.equal(seeded[199]?.message, 'Line 31');
  // The whole file is still on disk; only the in-memory list is capped.
  assert.equal(readFileSync(logPath, 'utf8').trim().split('\n').length, 230);
});

test('Logger rotates only when the log is larger than 512 KB on startup', (t: TestContext) => {
  const dir = makeDir(t, 'rotate');
  const logPath = join(dir, 'lilt.log');

  // Below the limit: the existing file is kept and appended to.
  writeFileSync(logPath, '2026-12-28T10:00:00.000Z INFO  old line\n', 'utf8');
  const kept = new Logger(logPath, true);
  kept.info('new line');
  const smallLines = readFileSync(logPath, 'utf8').trim().split('\n');
  assert.equal(smallLines.length, 2);
  assert.match(smallLines[0] ?? '', /old line$/);
  assert.equal(existsSync(`${logPath}.old`), false);

  // Above the limit: the old file becomes lilt.log.old and a new log starts empty.
  const bigLine = `${'x'.repeat(1023)}\n`;
  writeFileSync(logPath, bigLine.repeat(520), 'utf8');
  const bigSize = statSync(logPath).size;
  assert.ok(bigSize > 512 * 1024);
  const rotated = new Logger(logPath, true);
  assert.equal(existsSync(`${logPath}.old`), true);
  assert.equal(statSync(`${logPath}.old`).size, bigSize);
  assert.equal(existsSync(logPath), false, 'the new log file appears on the first line');
  assert.deepEqual(rotated.recent(), [], 'unreadable old lines are not seeded into the new ring');
  rotated.warn('fresh start');
  assert.equal(statSync(logPath).size > 0, true);
  assert.match(readFileSync(logPath, 'utf8'), /WARN {2}fresh start\n$/);
});

test('Logger works without a file and with non-Error failures', (t: TestContext) => {
  const logger = new Logger(null, true);
  logger.info('in memory only');
  logger.warn('careful');
  logger.error('plain failure');
  logger.error('with error', new Error('detail'));
  assert.deepEqual(
    logger.recent().map((entry) => [entry.level, entry.message]),
    [
      ['error', 'with error: detail'],
      ['error', 'plain failure'],
      ['warn', 'careful'],
      ['info', 'in memory only'],
    ],
  );
  logger.clear();
  assert.deepEqual(logger.recent(), []);
});

test('Logger ignores lines in an old log file that are not its own format', (t: TestContext) => {
  const dir = makeDir(t, 'seed');
  const logPath = join(dir, 'lilt.log');
  writeFileSync(
    logPath,
    ['garbage line', '', '2026-12-28T10:00:00.000Z INFO  good line', '2026-12-28T10:00:01.000Z WARN  warning'].join('\n') + '\n',
    'utf8',
  );
  const logger = new Logger(logPath, true);
  assert.deepEqual(
    logger.recent().map((entry) => [entry.level, entry.message]),
    [
      ['warn', 'warning'],
      ['info', 'good line'],
    ],
  );
});
