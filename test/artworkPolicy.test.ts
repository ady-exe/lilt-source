import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';

test('artwork policy hardening passes its C# unit tests', { skip: process.platform !== 'win32' }, (t) => {
  const root = resolve(import.meta.dirname, '..');
  const csc = join(
    process.env.WINDIR || 'C:\\Windows',
    'Microsoft.NET',
    'Framework64',
    'v4.0.30319',
    'csc.exe',
  );
  if (!existsSync(csc)) {
    t.skip('The .NET Framework C# compiler is not installed.');
    return;
  }
  const dir = mkdtempSync(join(tmpdir(), 'lilt-artwork-tests-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const exe = join(dir, 'artwork-tests.exe');
  const compile = spawnSync(
    csc,
    [
      '/nologo',
      '/optimize+',
      '/target:exe',
      `/out:${exe}`,
      join(root, 'src', 'desktop', 'ArtworkPolicy.cs'),
      join(root, 'test', 'artworkPolicyTests.cs'),
    ],
    { encoding: 'utf8', timeout: 30_000 },
  );
  assert.equal(compile.status, 0, `csc failed:\n${compile.stdout}\n${compile.stderr}`);
  const run = spawnSync(exe, [], { encoding: 'utf8', timeout: 30_000 });
  assert.equal(run.status, 0, `C# artwork policy tests failed:\n${run.stdout}\n${run.stderr}`);
  assert.match(run.stdout, /ArtworkPolicy tests passed: \d+/);
});
