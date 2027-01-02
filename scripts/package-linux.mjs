// Build the Linux x64 package: dist/Lilt-linux-x64.tar.gz.
//
// Runs on Linux only. Steps:
//   1. Bundle src/main.ts into build/lilt.cjs.
//   2. Build build/lilt-media (the native MPRIS helper) with gcc/GIO.
//   3. Build a single-file Node SEA executable (lilt-bin).
//   4. Assemble the launcher, desktop entry, installer, licence/notices and
//      tar.gz archive in dist/.
//
// Usage: node scripts/package-linux.mjs
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inject } from 'postject';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'));
const version = pkg.version;
const SENTINEL_FUSE = 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2';
const archiveName = 'Lilt-linux-x64.tar.gz';
const folderName = 'lilt-linux-x64';

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { cwd: root, stdio: 'inherit', ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} ${args.join(' ')} failed with exit code ${result.status ?? 'timeout'}`);
}

function step(message) {
  console.log(`\n> ${message}`);
}

if (process.platform !== 'linux') {
  console.error('npm run package:linux must run on Linux (it builds a Linux Node single executable and links GIO).');
  process.exit(1);
}

step('Bundling the background service');
run(process.execPath, ['scripts/build.mjs', '--minify']);

step('Building the Linux MPRIS media helper');
run(process.execPath, ['scripts/build-linux-media.mjs']);

step('Preparing the Node single-executable blob');
const buildDir = resolve(root, 'build');
const bundlePath = join(buildDir, 'lilt.cjs');
const blobPath = join(buildDir, 'sea-prep.blob');
const seaConfigPath = join(buildDir, 'sea-config.json');
writeFileSync(
  seaConfigPath,
  JSON.stringify(
    {
      main: bundlePath,
      output: blobPath,
      disableExperimentalSEAWarning: true,
      useSnapshot: false,
      useCodeCache: false,
    },
    null,
    2,
  ),
);
run(process.execPath, ['--experimental-sea-config', seaConfigPath]);
if (!existsSync(blobPath)) throw new Error('Node did not write the SEA blob.');

step('Creating the Linux single-file executable');
const distDir = resolve(root, 'dist');
const outDir = join(distDir, folderName);
rmSync(outDir, { recursive: true, force: true });
rmSync(join(distDir, archiveName), { force: true });
rmSync(join(distDir, `${archiveName}.sha256`), { force: true });
mkdirSync(outDir, { recursive: true });
const binaryPath = join(outDir, 'lilt-bin');
copyFileSync(process.execPath, binaryPath);
chmodSync(binaryPath, 0o755);
await inject(binaryPath, 'NODE_SEA_BLOB', readFileSync(blobPath), {
  sentinelFuse: SENTINEL_FUSE,
  overwrite: true,
});

step('Assembling the Linux package');
const linuxFiles = resolve(root, 'scripts', 'linux');
for (const name of ['lilt', 'install.sh', 'uninstall.sh']) {
  copyFileSync(join(linuxFiles, name), join(outDir, name));
  chmodSync(join(outDir, name), 0o755);
}
for (const name of ['lilt.desktop', 'README-linux.txt']) {
  copyFileSync(join(linuxFiles, name), join(outDir, name));
  chmodSync(join(outDir, name), 0o644);
}
copyFileSync(resolve(root, 'build', 'lilt-media'), join(outDir, 'lilt-media'));
chmodSync(join(outDir, 'lilt-media'), 0o755);
copyFileSync(resolve(root, 'assets', 'icon.svg'), join(outDir, 'lilt.svg'));
chmodSync(join(outDir, 'lilt.svg'), 0o644);
copyFileSync(resolve(root, 'LICENSE'), join(outDir, 'LICENSE'));
chmodSync(join(outDir, 'LICENSE'), 0o644);

// Node's distribution LICENSE carries the Node runtime's MIT license and the
// notices for the third-party components compiled into the official binary.
const nodeRoot = resolve(dirname(process.execPath), '..');
const nodeLicenseCandidates = [join(nodeRoot, 'LICENSE'), join(dirname(process.execPath), 'LICENSE')];
const nodeLicense = nodeLicenseCandidates.find((candidate) => existsSync(candidate));
if (nodeLicense) {
  copyFileSync(nodeLicense, join(outDir, 'NODE-LICENSE.txt'));
  chmodSync(join(outDir, 'NODE-LICENSE.txt'), 0o644);
}
const notices = [
  'THIRD-PARTY NOTICES',
  '===================',
  '',
  'Lilt for Linux embeds the Node.js runtime in lilt-bin. Node.js is licensed under the MIT',
  'License and includes third-party components; the full Node.js LICENSE file from the',
  'official distribution is included as NODE-LICENSE.txt.',
  '',
  'The Linux media helper (lilt-media) links dynamically against GLib/GIO from the',
  'system. GLib and GIO are licensed under the GNU Lesser General Public License;',
  'they are not bundled with Lilt.',
  '',
  'Lilt itself is licensed under the MIT License (see LICENSE).',
  '',
].join('\n');
writeFileSync(join(outDir, 'THIRD-PARTY-NOTICES.txt'), notices, { encoding: 'utf8', mode: 0o644 });

step('Writing the tar.gz archive');
run('tar', ['-czf', join(distDir, archiveName), '-C', distDir, folderName]);
const archivePath = join(distDir, archiveName);
const hash = createHash('sha256').update(readFileSync(archivePath)).digest('hex');
writeFileSync(join(distDir, `${archiveName}.sha256`), `${hash}  ${archiveName}\n`, 'utf8');

console.log('');
console.log(`Lilt ${version} packaged for Linux x64.`);
console.log(`  dist/${archiveName}   ${(statSync(archivePath).size / (1024 * 1024)).toFixed(2)} MB`);
console.log(`  SHA-256               ${hash}`);
