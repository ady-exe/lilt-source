// Turn assets/icon.svg into a multi-size Windows icon (build/icon.ico).
// Uses an installed Chromium browser in headless mode to rasterise the SVG at
// 512px, then Windows' own imaging library to downscale it to each size.
// Usage: node scripts/icon.mjs

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const SIZES = [16, 24, 32, 48, 64, 128, 256];
const RENDER_SIZE = 512;
const PNG_MAGIC = 0x89504e47;

function findBrowser() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    join(process.env.LOCALAPPDATA ?? '', 'Google\\Chrome\\Application\\chrome.exe'),
    'C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe',
    'C:\\Program Files (x86)\\BraveSoftware\\Brave-Browser\\Application\\brave.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ];
  return candidates.find((candidate) => candidate && existsSync(candidate)) ?? null;
}

function sleep(ms) {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, ms));
}

/** Build an .ico file that embeds one PNG per size (supported since Windows Vista). */
function buildIco(pngs) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(pngs.length, 4);

  const entries = [];
  let offset = 6 + pngs.length * 16;
  for (const { size, data } of pngs) {
    const entry = Buffer.alloc(16);
    entry.writeUInt8(size >= 256 ? 0 : size, 0);
    entry.writeUInt8(size >= 256 ? 0 : size, 1);
    entry.writeUInt8(0, 2);
    entry.writeUInt8(0, 3);
    entry.writeUInt16LE(1, 4);
    entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(data.length, 8);
    entry.writeUInt32LE(offset, 12);
    offset += data.length;
    entries.push(entry);
  }

  return Buffer.concat([header, ...entries, ...pngs.map((png) => png.data)]);
}

function psQuote(value) {
  return `'${value.replace(/'/g, "''")}'`;
}

function isPng(path) {
  if (!existsSync(path)) return false;
  try {
    const data = readFileSync(path);
    return data.length > 100 && data.readUInt32BE(0) === PNG_MAGIC;
  } catch {
    return false;
  }
}

export async function buildIcon(root) {
  if (process.platform !== 'win32') {
    console.warn('Icon generation uses Windows imaging tools; skipping on this platform.');
    return null;
  }
  const browser = findBrowser();
  if (!browser) {
    console.warn('No Chromium browser found for icon generation; keeping the default executable icon.');
    return null;
  }

  const buildDir = resolve(root, 'build');
  mkdirSync(buildDir, { recursive: true });
  const svg = readFileSync(resolve(root, 'assets/icon.svg'), 'utf8');
  const svgUrl = `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`;
  const pagePath = join(buildDir, 'icon-render.html');
  writeFileSync(
    pagePath,
    `<!doctype html><meta charset="utf-8"><style>
      html, body { margin: 0; width: 100%; height: 100%; background: transparent; overflow: hidden; }
      img { display: block; width: 100vw; height: 100vh; }
    </style><img src="${svgUrl}" alt="">`,
    'utf8',
  );

  const renderPath = join(buildDir, 'icon-render.png');
  rmSync(renderPath, { force: true });
  const profileDir = join(tmpdir(), `lilt-icon-${process.pid}`);
  rmSync(profileDir, { recursive: true, force: true });

  spawnSync(
    browser,
    [
      '--headless=new',
      '--no-sandbox',
      '--disable-gpu',
      '--hide-scrollbars',
      '--force-device-scale-factor=1',
      '--default-background-color=00000000',
      '--no-first-run',
      '--no-default-browser-check',
      `--user-data-dir=${profileDir}`,
      `--window-size=${RENDER_SIZE},${RENDER_SIZE}`,
      `--screenshot=${renderPath}`,
      '--virtual-time-budget=2500',
      pathToFileURL(pagePath).href,
    ],
    { timeout: 60_000, windowsHide: true, stdio: 'ignore' },
  );

  // The browser may finish writing a moment after its launcher exits.
  for (let waited = 0; waited < 10_000 && !isPng(renderPath); waited += 125) {
    await sleep(125);
  }
  rmSync(profileDir, { recursive: true, force: true });
  if (!isPng(renderPath)) {
    console.warn('The browser did not render the icon; keeping the default executable icon.');
    return null;
  }

  // Downscale the 512px render to every icon size using System.Drawing.
  const resizeScript = `
Add-Type -AssemblyName System.Drawing
$src = [System.Drawing.Image]::FromFile(${psQuote(renderPath)})
foreach ($s in @(16,24,32,48,64,128,256)) {
  $bmp = New-Object System.Drawing.Bitmap($s, $s, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
  $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $g.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality
  $g.Clear([System.Drawing.Color]::Transparent)
  $g.DrawImage($src, 0, 0, $s, $s)
  $g.Dispose()
  $bmp.Save((Join-Path ${psQuote(buildDir)} "icon-$s.png"), [System.Drawing.Imaging.ImageFormat]::Png)
  $bmp.Dispose()
}
$src.Dispose()
`;
  const resized = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', resizeScript], {
    encoding: 'utf8',
    windowsHide: true,
  });
  if (resized.status !== 0) {
    console.warn(`Could not resize the icon: ${(resized.stderr || '').trim()}`);
    return null;
  }

  const pngs = [];
  for (const size of SIZES) {
    const path = join(buildDir, `icon-${size}.png`);
    if (!isPng(path)) {
      console.warn(`Missing the ${size}px icon; keeping the default executable icon.`);
      return null;
    }
    pngs.push({ size, data: readFileSync(path) });
  }

  const icoPath = join(buildDir, 'icon.ico');
  writeFileSync(icoPath, buildIco(pngs));
  console.log(`Wrote build/icon.ico (${SIZES.join(', ')} px)`);
  return icoPath;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  await buildIcon(root);
}
