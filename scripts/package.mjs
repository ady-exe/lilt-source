// Build the standalone Windows desktop app: dist/Lilt.exe.
//
// Steps:
//   1. Bundle src/main.ts (the background service) into build/lilt.cjs.
//   2. Build build/LiltBackend.exe: a Node Single Executable Application.
//   3. Fetch the WebView2 SDK (build-time only) and compile the C# tray/window
//      host with the backend and WebView2 DLLs embedded as resources.
//   4. Stamp version info/icon on the host and write dist/Lilt.exe plus
//      SHA256SUMS.txt, LICENSE.txt and THIRD-PARTY-NOTICES.txt.
//
// Usage: node scripts/package.mjs [--skip-icon]
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inject } from 'postject';
import { rcedit } from 'rcedit';
import { buildIcon } from './icon.mjs';
import { ensureWebView2 } from './webview2.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'));
const version = pkg.version;
const SENTINEL_FUSE = 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2';
const CSC = join(process.env.WINDIR || 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { cwd: root, stdio: 'inherit', ...options });
  if (result.error) throw result.error;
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

/** Stamp a Windows executable's version resource (and icon when one is available). */
async function stampVersion(exePath, description, iconPath) {
  const options = {
    'version-string': {
      CompanyName: 'ady-exe',
      FileDescription: `Lilt ${version} - ${description}`,
      InternalName: 'Lilt',
      LegalCopyright: 'Copyright (c) 2026 ady. MIT License.',
      OriginalFilename: 'Lilt.exe',
      ProductName: 'Lilt',
    },
    'file-version': `${version}.0`,
    'product-version': `${version}.0`,
  };
  if (iconPath) options.icon = iconPath;
  await rcedit(exePath, options);
}

async function main() {
  const skipIcon = process.argv.includes('--skip-icon');

  step('Bundling the background service');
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

  step('Fetching the WebView2 SDK (desktop window)');
  const webView2Dir = await ensureWebView2(root);
  const webView2Core = join(webView2Dir, 'Microsoft.Web.WebView2.Core.dll');
  const webView2WinForms = join(webView2Dir, 'Microsoft.Web.WebView2.WinForms.dll');
  const webView2Loader = join(webView2Dir, 'WebView2Loader.dll');
  const webView2License = join(webView2Dir, 'LICENSE.txt');
  const webView2Notice = join(webView2Dir, 'NOTICE.txt');

  step('Compiling the native Windows media helper (LiltMedia.exe)');
  const buildDir = resolve(root, 'build');
  mkdirSync(buildDir, { recursive: true });
  const mediaOut = join(buildDir, 'LiltMedia.exe');
  const winMetadata = join(process.env.WINDIR || 'C:\\Windows', 'System32', 'WinMetadata');
  const mediaRefs = [
    '/r:System.dll',
    '/r:System.Core.dll',
    '/r:System.Runtime.dll',
    '/r:System.Runtime.WindowsRuntime.dll',
    '/r:System.Runtime.InteropServices.WindowsRuntime.dll',
  ];
  for (const name of ['Windows.Foundation', 'Windows.Foundation.Collections', 'Windows.Media', 'Windows.Media.Control', 'Windows.Media.Playback', 'Windows.Storage.Streams']) {
    const reference = join(winMetadata, `${name}.winmd`);
    if (existsSync(reference)) mediaRefs.push(`/r:${reference}`);
  }
  run(CSC, [
    '/nologo',
    '/target:exe',
    '/platform:x64',
    '/optimize+',
    ...mediaRefs,
    `/out:${mediaOut}`,
    resolve(root, 'src/media/Program.cs'),
  ]);
  if (!existsSync(mediaOut)) throw new Error('The C# compiler did not write build/LiltMedia.exe.');

  step('Preparing the Node single-executable blob (backend)');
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

  step('Creating build/LiltBackend.exe');
  const backendPath = join(buildDir, 'LiltBackend.exe');
  copyFileSync(process.execPath, backendPath);
  await stampVersion(backendPath, 'background service', iconPath);
  await inject(backendPath, 'NODE_SEA_BLOB', readFileSync(blobPath), { sentinelFuse: SENTINEL_FUSE, overwrite: true });

  step('Compiling the Lilt desktop window and tray host');
  if (!existsSync(CSC)) throw new Error(`The C# compiler was not found at ${CSC}.`);
  const hostSourceDir = resolve(root, 'build/host');
  mkdirSync(hostSourceDir, { recursive: true });
  const sourceNames = ['Program.cs', 'HostSupport.cs', 'ArtworkPolicy.cs', 'HostWidgets.cs', 'BrowserWindow.cs', 'LiltApplication.cs'];
  const hostSources = [];
  for (const name of sourceNames) {
    const source = readFileSync(resolve(root, 'src/desktop', name), 'utf8').replace(/__APP_VERSION__/g, version);
    const target = join(hostSourceDir, name);
    writeFileSync(target, source, 'utf8');
    hostSources.push(target);
  }

  const hostOut = join(buildDir, 'LiltHost.exe');
  const cscArgs = [
    '/nologo',
    '/target:winexe',
    '/platform:x64',
    '/optimize+',
    '/r:System.dll',
    '/r:System.Core.dll',
    '/r:System.Drawing.dll',
    '/r:System.Windows.Forms.dll',
    `/r:${webView2Core}`,
    `/r:${webView2WinForms}`,
    `/resource:${backendPath},lilt.backend.exe`,
    `/resource:${mediaOut},lilt.media.exe`,
    `/resource:${webView2Core},lilt.webview2.core.dll`,
    `/resource:${webView2WinForms},lilt.webview2.winforms.dll`,
    `/resource:${webView2Loader},lilt.webview2.loader.dll`,
    `/out:${hostOut}`,
  ];
  if (iconPath) cscArgs.push(`/win32icon:${iconPath}`);
  cscArgs.push(`/win32manifest:${resolve(root, 'src/desktop/app.manifest')}`);
  cscArgs.push(...hostSources);
  run(CSC, cscArgs);
  if (!existsSync(hostOut)) throw new Error('The C# compiler did not write build/LiltHost.exe.');

  step('Writing dist/Lilt.exe, checksums and notices');
  const distDir = resolve(root, 'dist');
  mkdirSync(distDir, { recursive: true });
  const exePath = join(distDir, 'Lilt.exe');
  copyFileSync(hostOut, exePath);
  await stampVersion(exePath, 'synced Spotify lyrics on your Discord status', iconPath);

  const hash = createHash('sha256').update(readFileSync(exePath)).digest('hex');
  writeFileSync(join(distDir, 'SHA256SUMS.txt'), `${hash}  Lilt.exe\n`, 'utf8');
  const licensePath = resolve(root, 'LICENSE');
  if (!existsSync(licensePath)) throw new Error('LICENSE is missing; it is copied to dist/LICENSE.txt by the packager.');
  copyFileSync(licensePath, join(distDir, 'LICENSE.txt'));
  const notices = [
    'THIRD-PARTY NOTICES',
    '===================',
    '',
    'Lilt\'s desktop window uses the Microsoft Edge WebView2 SDK and the Microsoft Edge WebView2 Runtime',
    'already present on Windows. The SDK files embedded in Lilt.exe (Microsoft.Web.WebView2.Core.dll,',
    'Microsoft.Web.WebView2.WinForms.dll and WebView2Loader.dll, version 1.0.4443.33) are redistributed',
    'under the terms below.',
    '',
    'Windows, Microsoft Edge and WebView2 are trademarks of Microsoft Corporation.',
    '',
    '--- Microsoft.Web.WebView2 LICENSE ---',
    readFileSync(webView2License, 'utf8').trim(),
    '',
    '--- Microsoft.Web.WebView2 NOTICE ---',
    readFileSync(webView2Notice, 'utf8').trim(),
    '',
  ].join('\n');
  writeFileSync(join(distDir, 'THIRD-PARTY-NOTICES.txt'), notices, 'utf8');

  console.log('');
  console.log(`Lilt ${version} packaged as a Windows desktop app.`);
  console.log(`  dist/Lilt.exe                  ${megabytes(exePath)}`);
  console.log(`  build/LiltBackend.exe          ${megabytes(backendPath)}`);
  console.log(`  SHA-256                        ${hash}`);
}

await main();
