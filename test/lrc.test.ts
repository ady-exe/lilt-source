import assert from 'node:assert/strict';
import test from 'node:test';
import { findActiveLine, parseLrc } from '../src/lyrics/lrc.ts';

test('parseLrc reads timestamps, repeated stamps, word tags and [offset]', () => {
  const source = [
    '\uFEFF[ar:Someone]',
    '[ti:A Song]',
    '[offset:250]',
    '[00:01.5]First line',
    '[00:03.05][00:10.50]Repeated line',
    '[00:06.00]<00:06.00>Word <00:06.50>timed',
    '[00:08.125]',
    'plain text with no timestamp',
    '[00:12.345.678]not a timestamp',
    '',
  ].join('\r\n');

  assert.deepEqual(parseLrc(source), [
    { timeMs: 1250, text: 'First line' },
    { timeMs: 2800, text: 'Repeated line' },
    { timeMs: 5750, text: 'Word timed' },
    { timeMs: 7875, text: '' },
    { timeMs: 10250, text: 'Repeated line' },
  ]);
});

test('parseLrc clamps lines that go below zero and keeps file order for ties', () => {
  const source = ['[offset:500]', '[00:00.20]Early', '[00:02.00]B first', '[00:02.000]B second'].join('\n');
  assert.deepEqual(parseLrc(source), [
    { timeMs: 0, text: 'Early' },
    { timeMs: 1500, text: 'B first' },
    { timeMs: 1500, text: 'B second' },
  ]);
});

test('parseLrc supports one-, two- and three-digit fractions', () => {
  const lines = parseLrc('[00:01.1]a\n[00:01.12]b\n[00:01.123]c');
  assert.deepEqual(
    lines.map((line) => line.timeMs),
    [1100, 1120, 1123],
  );
});

test('parseLrc returns an empty list when there are no timed lines', () => {
  assert.deepEqual(parseLrc(''), []);
  assert.deepEqual(parseLrc('[ar:Only metadata]\njust text'), []);
});

test('findActiveLine returns the last line whose time has passed', () => {
  const lines = parseLrc('[00:01.00]One\n[00:03.00]Two\n[00:05.00]Three');

  assert.equal(findActiveLine(lines, 0), null);
  assert.equal(findActiveLine(lines, 999), null);
  assert.equal(findActiveLine(lines, 1000)?.text, 'One');
  assert.equal(findActiveLine(lines, 2999)?.text, 'One');
  assert.equal(findActiveLine(lines, 3000)?.text, 'Two');
  assert.equal(findActiveLine(lines, 4999)?.text, 'Two');
  assert.equal(findActiveLine(lines, 9000)?.text, 'Three');
  assert.equal(findActiveLine([], 5000), null);
});

test('findActiveLine picks the later of two lines with the same timestamp', () => {
  const lines = parseLrc('[00:02.00]First\n[00:02.00]Second');
  assert.equal(findActiveLine(lines, 2000)?.text, 'Second');
});
