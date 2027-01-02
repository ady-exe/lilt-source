// Builds the Linux MPRIS media helper (build/lilt-media) with GCC and GIO.
// Requires Linux, gcc, pkg-config and libglib2.0-dev.
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const source = resolve(root, 'src', 'media', 'linux', 'LiltMedia.c');
const output = resolve(root, 'build', 'lilt-media');

function run(command, args) {
  const result = spawnSync(command, args, { encoding: 'utf8' });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(' ')} failed:\n${result.stdout || ''}${result.stderr || ''}`);
  }
  return result.stdout;
}

if (process.platform !== 'linux') {
  console.error('The Linux media helper can only be built on Linux (needs gcc, pkg-config and libglib2.0-dev).');
  process.exit(1);
}
if (!existsSync(source)) throw new Error(`Missing Linux media helper source: ${source}`);
const cflags = run('pkg-config', ['--cflags', 'gio-2.0']).trim().split(/\s+/).filter(Boolean);
const libs = run('pkg-config', ['--libs', 'gio-2.0']).trim().split(/\s+/).filter(Boolean);
mkdirSync(dirname(output), { recursive: true });
const result = spawnSync('gcc', ['-O2', '-Wall', '-Wextra', '-o', output, source, ...cflags, ...libs], {
  stdio: 'inherit',
});
if (result.error) throw result.error;
if (result.status !== 0) throw new Error(`gcc failed with exit code ${result.status ?? 'unknown'}`);
chmodSync(output, 0o755);
console.log(`Built ${output}`);
