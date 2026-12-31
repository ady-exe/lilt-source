// Repeatable stress check for the native widgets (mini-player and
// track-change notifications): open/close cycles, accent switching, a visible
// soak and real track changes. It reports process-tree memory, CPU, handles
// and GDI/USER object counts so leaks show up before a long soak.
//
// Usage: node scripts/widget-benchmark.mjs [--cycles 10] [--soak-seconds 30] [--track-changes 4] [--isolated-desktop]
// Needs dist/Lilt.exe, Windows and Spotify desktop playing for the track-change
// part. Everything runs in an isolated temp folder/port; a running Lilt is
// never touched. --isolated-desktop runs the windows on a separate Windows
// desktop so a long unattended soak does not pop up on the active desktop.
// Writes build/widget-benchmark.json.
import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const distExe = join(root, 'dist', 'Lilt.exe');
if (!existsSync(distExe)) {
  console.error('dist/Lilt.exe is missing. Run npm run package first.');
  process.exit(1);
}

function numberArg(name, fallback) {
  const index = process.argv.indexOf(name);
  if (index === -1) return fallback;
  const value = Number(process.argv[index + 1]);
  return Number.isFinite(value) && value >= 0 ? Math.floor(value) : fallback;
}

const cycles = Math.max(1, numberArg('--cycles', 10));
const soakSeconds = numberArg('--soak-seconds', 30);
const trackChanges = numberArg('--track-changes', 4);
const isolatedDesktop = process.argv.includes('--isolated-desktop');
const port = Number(process.env.LILT_WIDGETS_PORT || 44031);
const suffix = process.env.LILT_WIDGETS_SUFFIX || 'widgets';
const desktopName = `LiltWidgets-${suffix.replace(/[^0-9A-Za-z_-]/g, '')}`.slice(0, 40);
const base = join(tmpdir(), `lilt-widgets-${suffix}`);
const target = join(base, 'app', 'Lilt.exe');
const env = {
  ...process.env,
  LILT_DATA_DIR: join(base, 'data'),
  LILT_BACKUP_DIR: join(base, 'backups'),
  LILT_PORT: String(port),
  LILT_INSTANCE_SUFFIX: suffix,
};
for (const key of ['WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS', 'LILT_NO_OPEN', 'LILT_UPDATE_API_URL']) delete env[key];
const localAppData = process.env.LOCALAPPDATA || join(process.env.USERPROFILE || '.', 'AppData', 'Local');
const helperPath = join(base, 'tree.ps1');
const logPath = join(env.LILT_DATA_DIR, 'host.log');
const resultPath = resolve(root, 'build', 'widget-benchmark.json');

rmSync(base, { recursive: true, force: true });
rmSync(join(localAppData, 'Lilt', `WebView2-${suffix}`), { recursive: true, force: true });
rmSync(join(localAppData, 'Lilt', `updates-${suffix}`), { recursive: true, force: true });
mkdirSync(join(base, 'app'), { recursive: true });
copyFileSync(distExe, target);

writeFileSync(
  helperPath,
  `param([int]$rootPid)
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class WidgetTree {
  [DllImport("user32.dll")] public static extern uint GetGuiResources(IntPtr hProcess, uint flags);
}
"@
$all = Get-CimInstance Win32_Process
$ids = New-Object 'System.Collections.Generic.HashSet[int]'
[void]$ids.Add($rootPid)
$changed = $true
while ($changed) {
  $changed = $false
  foreach ($p in $all) {
    $par = [int]$p.ParentProcessId
    $child = [int]$p.ProcessId
    if ($ids.Contains($par) -and -not $ids.Contains($child)) { [void]$ids.Add($child); $changed = $true }
  }
}
$perf = @{}
try {
  foreach ($pp in (Get-CimInstance Win32_PerfFormattedData_PerfProc_Process -ErrorAction SilentlyContinue)) { $perf[[int]$pp.IDProcess] = [double]$pp.WorkingSetPrivate }
} catch { }
$rows = @()
foreach ($id in $ids) {
  $gp = Get-Process -Id $id -ErrorAction SilentlyContinue
  if (-not $gp) { continue }
  $pws = if ($perf.ContainsKey([int]$gp.Id)) { [math]::Round($perf[[int]$gp.Id] / 1MB, 1) } else { [math]::Round($gp.PrivateMemorySize64 / 1MB, 1) }
  $gdi = 0; $user = 0
  try { $gdi = [int][WidgetTree]::GetGuiResources($gp.Handle, 0); $user = [int][WidgetTree]::GetGuiResources($gp.Handle, 1) } catch { }
  $rows += [pscustomobject]@{
    Name = $gp.ProcessName; PID = $gp.Id
    WS = [math]::Round($gp.WorkingSet64 / 1MB, 1)
    Private = [math]::Round($gp.PrivateMemorySize64 / 1MB, 1)
    PrivateWS = $pws
    Handles = [int]$gp.HandleCount
    Gdi = $gdi
    User = $user
    CPU = [math]::Round($gp.TotalProcessorTime.TotalSeconds, 3)
  }
}
ConvertTo-Json -InputObject $rows -Compress
`,
  'utf8',
);

const sleep = (ms) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms));
const round = (value) => Math.round(value * 10) / 10;
const readHostLog = () => (existsSync(logPath) ? readFileSync(logPath, 'utf8') : '');
const logCount = (pattern, text = readHostLog()) => (text.match(pattern) || []).length;
async function waitForLog(pattern, atLeast, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (logCount(pattern) >= atLeast) return true;
    await sleep(150);
  }
  return false;
}

function sample(hostPid) {
  const out = spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', helperPath, String(hostPid)], {
    encoding: 'utf8',
  });
  let list = [];
  try {
    const parsed = JSON.parse((out.stdout || '[]').trim() || '[]');
    list = Array.isArray(parsed) ? parsed : [parsed];
  } catch {
    list = [];
  }
  const total = (key) => round(list.reduce((sum, row) => sum + (Number(row[key]) || 0), 0));
  const host = list.find((row) => row.Name === 'Lilt');
  return {
    at: new Date().toISOString(),
    totals: {
      privateWorkingSetMb: total('PrivateWS'),
      privateMb: total('Private'),
      wsMb: total('WS'),
      handles: total('Handles'),
      gdi: total('Gdi'),
      user: total('User'),
      cpuSeconds: round(list.reduce((sum, row) => sum + (Number(row.CPU) || 0), 0) * 100) / 100,
      processes: list.length,
      webview2: list.filter((row) => /msedgewebview2/i.test(row.Name || '')).length,
    },
    host: host
      ? { privateWorkingSetMb: host.PrivateWS, privateMb: host.Private, handles: host.Handles, gdi: host.Gdi, user: host.User, cpuSeconds: host.CPU }
      : null,
    processes: list.map((row) => ({
      name: row.Name,
      pid: row.PID,
      privateWorkingSetMb: row.PrivateWS,
      wsMb: row.WS,
      handles: row.Handles,
      gdi: row.Gdi,
      user: row.User,
    })),
  };
}

async function api(path, options = {}) {
  const response = await fetch(`http://127.0.0.1:${port}${path}`, {
    ...options,
    headers: { Accept: 'application/json', ...(options.body ? { 'Content-Type': 'application/json' } : {}) },
    signal: AbortSignal.timeout(10_000),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || `HTTP ${response.status} for ${path}`);
  return body;
}
const postConfig = (patch) => api('/api/config', { method: 'POST', body: JSON.stringify(patch) });

async function waitHealth() {
  for (let i = 0; i < 160; i++) {
    try {
      const health = await api('/api/health');
      if (health.version) return health;
    } catch {
      // still starting
    }
    await sleep(250);
  }
  throw new Error('Lilt did not become healthy on the widget-benchmark port.');
}

const results = {
  startedAt: new Date().toISOString(),
  version: null,
  cycles,
  soakSeconds,
  trackChanges,
  isolatedDesktop,
  samples: {},
  checks: {},
  notes: [],
};
let host = null;
let hostPid = null;

try {
  if (isolatedDesktop) {
    const csc = join(process.env.WINDIR || 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
    const launcher = resolve(root, 'build', 'launch-on-desktop.exe');
    mkdirSync(dirname(launcher), { recursive: true });
    const compile = spawnSync(
      csc,
      ['/nologo', '/optimize+', '/target:exe', `/out:${launcher}`, resolve(root, 'scripts', 'launch-on-desktop.cs')],
      { encoding: 'utf8' },
    );
    if (compile.status !== 0) {
      throw new Error(`Could not build the isolated-desktop launcher:\n${compile.stdout}\n${compile.stderr}`);
    }
    host = spawn(launcher, [desktopName, target, '--tray'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    host.stderr.setEncoding('utf8');
    host.stdout.setEncoding('utf8');
    hostPid = await new Promise((resolvePid, rejectPid) => {
      let stderr = '';
      let buffer = '';
      const timer = setTimeout(() => rejectPid(new Error('Timed out waiting for the isolated-desktop host.')), 15_000);
      host.stderr.on('data', (chunk) => { stderr += chunk; });
      host.stdout.on('data', (chunk) => {
        buffer += chunk;
        if (!buffer.includes('\n')) return;
        clearTimeout(timer);
        const pid = Number(buffer.split(/\r?\n/)[0].trim());
        if (Number.isInteger(pid) && pid > 0) resolvePid(pid);
        else rejectPid(new Error(`The isolated-desktop launcher did not report a PID: ${stderr}`));
      });
      host.on('error', (error) => {
        clearTimeout(timer);
        rejectPid(error);
      });
      host.on('exit', (code) => {
        clearTimeout(timer);
        rejectPid(new Error(`The isolated-desktop launcher exited early (${code}): ${stderr}`));
      });
    });
    host.stdout.destroy();
  } else {
    host = spawn(target, ['--tray'], { env, stdio: 'ignore' });
    hostPid = host.pid;
    host.on('error', (error) => {
      results.error = `Could not start Lilt: ${error.message}`;
    });
  }

  const health = await waitHealth();
  results.version = health.version;
  await sleep(2000);
  results.samples.before = sample(hostPid);

  // 1. Mini-player visible soak.
  await postConfig({ miniPlayer: true, notifyTrackChange: false, accent: 'coral' });
  await waitForLog(/Mini-player opened\./g, 1);
  await sleep(600);
  const soakStart = sample(hostPid);
  results.samples.miniPlayerStart = soakStart;
  let lastSoak = soakStart;
  const soakSamples = [];
  if (soakSeconds > 0) {
    const step = Math.max(5, Math.ceil(soakSeconds / 4));
    let remaining = soakSeconds;
    while (remaining > 0) {
      const chunk = Math.min(step, remaining);
      await sleep(chunk * 1000);
      remaining -= chunk;
      lastSoak = sample(hostPid);
      soakSamples.push(lastSoak);
    }
  }
  results.samples.miniPlayerSoakEnd = lastSoak;
  results.samples.miniPlayerSoakSeries = soakSamples;

  // 2. Repeated close/reopen cycles with accent changes.
  const accents = ['coral', 'violet', 'mint', 'amber', 'sky'];
  for (let i = 0; i < cycles; i++) {
    await postConfig({ miniPlayer: false });
    await waitForLog(/Mini-player hidden\./g, i + 1);
    await postConfig({ miniPlayer: true, accent: accents[i % accents.length] });
    await waitForLog(/Mini-player opened\./g, i + 2);
  }
  await sleep(300);
  results.samples.afterCycles = sample(hostPid);

  // 3. Track changes exercise artwork lookup, cache churn and notifications.
  const state = await api('/api/state');
  const playing = Boolean(state.nowPlaying);
  results.playing = playing;
  const artworkUrls = new Set();
  const trackSamples = [];
  if (playing && trackChanges > 0) {
    await postConfig({ notifyTrackChange: true, miniPlayer: true });
    // Let the host poll the new setting before the first track change.
    await sleep(1300);
    let failures = 0;
    for (let i = 0; i < trackChanges; i++) {
      try {
        await api('/api/playback/control', { method: 'POST', body: JSON.stringify({ action: 'next' }) });
        failures = 0;
      } catch (error) {
        failures++;
        results.notes.push(`track change ${i + 1} failed: ${error.message}`);
        if (failures >= 3) break;
      }
      await sleep(1900);
      const hostState = await api('/api/host');
      if (hostState.artworkUrl) artworkUrls.add(hostState.artworkUrl);
      trackSamples.push(sample(hostPid));
    }
    results.samples.trackChanges = trackSamples;
  } else if (!playing) {
    results.notes.push('Spotify was not playing, so track-change checks were skipped.');
  }
  results.samples.afterTracks = sample(hostPid);
  results.trackArtworkUrls = [...artworkUrls];

  await postConfig({ notifyTrackChange: false, miniPlayer: false, accent: 'coral' });
  await waitForLog(/Mini-player hidden\./g, cycles + 1);
  await sleep(500);
  results.samples.after = sample(hostPid);

  const log = readHostLog();
  results.hostLog = {
    miniOpened: logCount(/Mini-player opened\./g, log),
    miniHidden: logCount(/Mini-player hidden\./g, log),
    miniClosedFromWindow: logCount(/Mini-player closed from its window\./g, log),
    notifications: logCount(/Track notification:/g, log),
  };
  results.hostLogLines = log
    .split(/\r?\n/)
    .filter((line) => /Mini-player|Track notification|Window|dashboard|WebView2/i.test(line))
    .slice(-80);

  const hostStart = results.samples.before.host || {};
  const hostWarm = results.samples.miniPlayerStart.host || {};
  const hostEnd = results.samples.after.host || {};
  const hostPws = (host) => Number(host?.privateWorkingSetMb ?? host?.privateMb ?? 0);
  const hostGdiGrowth = (hostEnd.gdi || 0) - (hostStart.gdi || 0);
  const hostHandleGrowth = (hostEnd.handles || 0) - (hostStart.handles || 0);
  const hostPrivateGrowth = round(hostPws(hostEnd) - hostPws(hostStart));
  // Steady-state growth starts once the widgets and their GDI resources exist,
  // so one-time initialisation is reported separately from leaks.
  const steadyGdiGrowth = (hostEnd.gdi || 0) - (hostWarm.gdi || 0);
  const steadyHandleGrowth = (hostEnd.handles || 0) - (hostWarm.handles || 0);
  const steadyPrivateGrowth = round(hostPws(hostEnd) - hostPws(hostWarm));
  const soakPrivateGrowth = round(
    results.samples.miniPlayerSoakEnd.totals.privateWorkingSetMb - results.samples.miniPlayerStart.totals.privateWorkingSetMb,
  );
  const finalPrivateGrowth = round(
    results.samples.after.totals.privateWorkingSetMb - results.samples.miniPlayerStart.totals.privateWorkingSetMb,
  );
  const sampleList = [
    results.samples.before,
    results.samples.miniPlayerStart,
    ...soakSamples,
    results.samples.afterCycles,
    ...trackSamples,
    results.samples.afterTracks,
    results.samples.after,
  ].filter(Boolean);
  const sawDashboard = sampleList.some((entry) => (entry.totals.webview2 || 0) > 0);
  if (results.hostLog.miniClosedFromWindow > 0) {
    results.notes.push('The mini-player was closed from its window during the run (an external click), so the visible soak was interrupted.');
  }
  if (sawDashboard) {
    results.notes.push('A WebView2 dashboard process was visible during the run, so total memory includes the open window; host-only numbers remain valid.');
  }
  results.interference = { externalMiniCloses: results.hostLog.miniClosedFromWindow, dashboardOpened: sawDashboard };
  results.deltas = {
    hostGdiGrowth,
    hostHandleGrowth,
    hostPrivateGrowthMb: hostPrivateGrowth,
    steadyGdiGrowth,
    steadyHandleGrowth,
    steadyPrivateGrowthMb: steadyPrivateGrowth,
    soakPrivateGrowthMb: soakPrivateGrowth,
    finalPrivateGrowthMb: finalPrivateGrowth,
  };
  results.checks = {
    gdiStable: steadyGdiGrowth <= 20,
    handlesStable: steadyHandleGrowth <= 120,
    hostPrivateStable: steadyPrivateGrowth <= 10,
    soakMemoryBounded: soakPrivateGrowth <= 25,
    totalPrivateBounded: finalPrivateGrowth <= 35,
    miniPlayerOpened: results.hostLog.miniOpened >= cycles + 1,
    miniPlayerHidden: results.hostLog.miniHidden >= cycles,
    notificationsVisible: !playing || results.hostLog.notifications >= Math.min(trackChanges, 1),
    noInterference: results.hostLog.miniClosedFromWindow === 0 && !sawDashboard,
    noSpawnError: !results.error,
  };
  results.ok = Object.values(results.checks).every(Boolean);
  results.finishedAt = new Date().toISOString();
  console.log(`Widget benchmark: Lilt ${results.version}, ${cycles} cycles, soak ${soakSeconds}s, ${trackChanges} track change(s)`);
  console.log(`  mini-player soak: ${results.samples.miniPlayerStart.totals.privateWorkingSetMb} -> ${results.samples.miniPlayerSoakEnd.totals.privateWorkingSetMb} MB private WS (${results.samples.miniPlayerSoakEnd.host?.gdi ?? '?'} host GDI objects)`);
  console.log(`  after cycles:     ${results.samples.afterCycles.totals.privateWorkingSetMb} MB private WS, host ${results.samples.afterCycles.host?.gdi ?? '?'} GDI / ${results.samples.afterCycles.host?.handles ?? '?'} handles`);
  console.log(`  after tracks:     ${results.samples.afterTracks.totals.privateWorkingSetMb} MB private WS, artwork URLs seen: ${results.trackArtworkUrls.length}`);
  console.log(`  final:            ${results.samples.after.totals.privateWorkingSetMb} MB private WS; process-tree growth soak ${soakPrivateGrowth} MB / final ${finalPrivateGrowth} MB; host growth total ${hostPrivateGrowth} MB / ${hostGdiGrowth} GDI / ${hostHandleGrowth} handles; steady ${steadyPrivateGrowth} MB / ${steadyGdiGrowth} GDI / ${steadyHandleGrowth} handles`);
  console.log(`  host.log:         ${results.hostLog.miniOpened} opens, ${results.hostLog.miniHidden} hides, ${results.hostLog.notifications} notifications`);
  if (results.notes.length) console.log(`  notes:            ${results.notes.join(' ')}`);
  console.log(`  checks:           ${JSON.stringify(results.checks)}`);
  console.log(results.ok ? 'WIDGET BENCHMARK PASSED' : 'WIDGET BENCHMARK FAILED');
} catch (error) {
  results.error = error instanceof Error ? error.stack || error.message : String(error);
  results.ok = false;
  console.error(results.error);
} finally {
  mkdirSync(dirname(resultPath), { recursive: true });
  writeFileSync(resultPath, JSON.stringify(results, null, 2) + '\n', 'utf8');
  console.log(`Saved ${resultPath}`);
  try {
    spawnSync(target, ['--quit'], { env, stdio: 'ignore', timeout: 10_000 });
  } catch {
    // ignore
  }
  if (host) {
    for (let i = 0; i < 30 && host.exitCode === null; i++) await sleep(200);
    if (host.exitCode === null) {
      if (isolatedDesktop && hostPid) {
        try {
          spawnSync('taskkill', ['/PID', String(hostPid), '/T', '/F'], { stdio: 'ignore', timeout: 10_000 });
        } catch {
          // ignore
        }
      }
      try {
        host.kill();
      } catch {
        // ignore
      }
      await sleep(800);
    }
  }
  rmSync(base, { recursive: true, force: true });
  rmSync(join(localAppData, 'Lilt', `WebView2-${suffix}`), { recursive: true, force: true });
  rmSync(join(localAppData, 'Lilt', `updates-${suffix}`), { recursive: true, force: true });
}
process.exit(results.ok ? 0 : 1);
