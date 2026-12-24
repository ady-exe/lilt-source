// Bundle src/main.ts (plus the dashboard files and logo) into build/lilt.cjs.
// Usage: node scripts/build.mjs [--minify]

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'));
const minify = process.argv.includes('--minify');

await build({
  absWorkingDir: root,
  entryPoints: ['src/main.ts'],
  outfile: 'build/lilt.cjs',
  bundle: true,
  platform: 'node',
  target: 'node24',
  format: 'cjs',
  minify,
  legalComments: 'none',
  logLevel: 'info',
  loader: {
    '.html': 'text',
    '.css': 'text',
    '.js': 'text',
    '.svg': 'text',
  },
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
  },
});

console.log(`Built build/lilt.cjs (Lilt ${pkg.version}${minify ? ', minified' : ''})`);
