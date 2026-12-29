// Fetches the Microsoft WebView2 SDK (build-time only) used by the desktop host.
// The SDK's managed DLLs and WebView2Loader.dll are embedded inside Lilt.exe;
// nothing here is a runtime dependency of the source/development build.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const WEBVIEW2_VERSION = '1.0.4443.33';
export const WEBVIEW2_SHA256 = 'a570cb0767db31c525040c4f889aa32cedbd71ff92d5fc2e0e98b85f9530d44b';

export const WEBVIEW2_FILES = [
  'Microsoft.Web.WebView2.Core.dll',
  'Microsoft.Web.WebView2.WinForms.dll',
  'WebView2Loader.dll',
  'LICENSE.txt',
  'NOTICE.txt',
];

const ZIP_ENTRIES = {
  'Microsoft.Web.WebView2.Core.dll': 'lib/net462/Microsoft.Web.WebView2.Core.dll',
  'Microsoft.Web.WebView2.WinForms.dll': 'lib/net462/Microsoft.Web.WebView2.WinForms.dll',
  'WebView2Loader.dll': 'runtimes/win-x64/native/WebView2Loader.dll',
  'LICENSE.txt': 'LICENSE.txt',
  'NOTICE.txt': 'NOTICE.txt',
};

export function webView2Dir(root) {
  return resolve(root, 'build', 'webview2');
}

function hasAllFiles(dir) {
  return WEBVIEW2_FILES.every((name) => existsSync(join(dir, name)));
}

/**
 * Make sure build/webview2 has the SDK files. Cached after the first fetch and
 * verified against the pinned package hash. Returns the directory path.
 */
export async function ensureWebView2(root) {
  const dir = webView2Dir(root);
  const markerPath = join(dir, 'VERSION');
  const marker = `${WEBVIEW2_VERSION} ${WEBVIEW2_SHA256}`;
  if (hasAllFiles(dir) && existsSync(markerPath) && readFileSync(markerPath, 'utf8').trim() === marker) {
    return dir;
  }

  console.log(`Downloading Microsoft.Web.WebView2 ${WEBVIEW2_VERSION} for the desktop host...`);
  const url = `https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/${WEBVIEW2_VERSION}/microsoft.web.webview2.${WEBVIEW2_VERSION}.nupkg`;
  let response;
  try {
    response = await fetch(url, { headers: { Accept: 'application/octet-stream' } });
  } catch (error) {
    throw new Error(`Could not download the WebView2 SDK: ${error instanceof Error ? error.message : error}`);
  }
  if (!response.ok) throw new Error(`Could not download the WebView2 SDK: HTTP ${response.status}`);
  const zip = Buffer.from(await response.arrayBuffer());
  const actual = createHash('sha256').update(zip).digest('hex');
  if (actual !== WEBVIEW2_SHA256) {
    throw new Error(`WebView2 SDK hash mismatch: expected ${WEBVIEW2_SHA256}, got ${actual}`);
  }

  const temp = resolve(root, 'build', 'webview2-tmp');
  rmSync(temp, { recursive: true, force: true });
  mkdirSync(temp, { recursive: true });
  const zipPath = join(temp, 'sdk.zip');
  writeFileSync(zipPath, zip);
  // Windows 10/11 ships bsdtar, which extracts zip archives.
  const result = spawnSync('tar.exe', ['-xf', zipPath, '-C', temp], { stdio: 'inherit' });
  if (result.status !== 0) {
    throw new Error('Could not extract the WebView2 SDK with tar.exe.');
  }

  mkdirSync(dir, { recursive: true });
  for (const [name, entry] of Object.entries(ZIP_ENTRIES)) {
    const source = join(temp, ...entry.split('/'));
    if (!existsSync(source)) throw new Error(`The WebView2 SDK did not contain ${entry}.`);
    copyFileSync(source, join(dir, name));
  }
  writeFileSync(markerPath, marker + '\n', 'utf8');
  rmSync(temp, { recursive: true, force: true });
  console.log(`WebView2 SDK ready in ${dir}`);
  return dir;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  await ensureWebView2(root);
}
