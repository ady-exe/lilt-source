// Build the standalone Windows executable: dist/Lilt.exe.
//
// Steps: bundle (minified) -> make a Node SEA blob -> copy node.exe ->
// stamp version info and icon -> inject the blob -> write checksums.
// Usage: node scripts/package.mjs [--skip-icon]

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inject } from 'postject';
import { rcedit } from 'rcedit';
import { buildIcon } from './icon.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'));
const version = pkg.version;
const SENTINEL_FUSE = 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2';

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { cwd: root, stdio: 'inherit', ...options });
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(' ')} failed with exit code ${result.status ?? 'timeout'}`);
  }
}

function step(message) {
  console.log(`\n> ${message}`);
}

function megabytes(path) {
  return `${(statSync(path).size / (1024 * 1024)).toFixed(1)} MB`;
}

async function main() {
  const skipIcon = process.argv.includes('--skip-icon');

  step('Bundling Lilt');
  run(process.execPath, ['scripts/build.mjs', '--minify']);

  step('Generating the Windows icon');
  let iconPath = null;
  const cachedIconPath = resolve(root, 'build/icon.ico');
  if (skipIcon) {
    console.log('Skipped (--skip-icon).');
  } else {
    try {
      iconPath = await buildIcon(root);
    } catch (error) {
      console.warn(`Icon generation failed (${error instanceof Error ? error.message : error}); trying the existing icon.`);
    }
  }
  if (!iconPath && existsSync(cachedIconPath)) {
    iconPath = cachedIconPath;
    console.log('Using the existing build/icon.ico.');
  } else if (!iconPath) {
    console.warn('No icon was generated and no build/icon.ico exists; using the default executable icon.');
  }

  step('Preparing the Node single-executable blob');
  const bundlePath = resolve(root, 'build/lilt.cjs');
  const blobPath = resolve(root, 'build/sea-prep.blob');
  const seaConfigPath = resolve(root, 'build/sea-config.json');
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

  step('Creating dist/Lilt.exe');
  const distDir = resolve(root, 'dist');
  mkdirSync(distDir, { recursive: true });
  const exePath = join(distDir, 'Lilt.exe');
  copyFileSync(process.execPath, exePath);

  step('Stamping version information');
  const options = {
    'version-string': {
      CompanyName: 'ady-exe',
      FileDescription: `Lilt ${version} — synced Spotify lyrics on your Discord status`,
      InternalName: 'Lilt',
      LegalCopyright: 'Copyright (c) 2026 ady. All rights reserved.',
      OriginalFilename: 'Lilt.exe',
      ProductName: 'Lilt',
    },
    'file-version': `${version}.0`,
    'product-version': `${version}.0`,
  };
  if (iconPath) options.icon = iconPath;
  await rcedit(exePath, options);

  step('Injecting the app into Lilt.exe');
  const blob = readFileSync(blobPath);
  await inject(exePath, 'NODE_SEA_BLOB', blob, { sentinelFuse: SENTINEL_FUSE, overwrite: true });

  step('Writing checksums and license');
  const hash = createHash('sha256').update(readFileSync(exePath)).digest('hex');
  writeFileSync(join(distDir, 'SHA256SUMS.txt'), `${hash}  Lilt.exe\n`, 'utf8');
  const licensePath = resolve(root, 'LICENSE');
  if (existsSync(licensePath)) copyFileSync(licensePath, join(distDir, 'LICENSE.txt'));

  console.log('');
  console.log(`Lilt ${version} packaged.`);
  console.log(`  dist/Lilt.exe        ${megabytes(exePath)}`);
  console.log(`  SHA-256              ${hash}`);
}

await main();
