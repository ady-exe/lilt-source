// Measures the published desktop build in four real states: fresh hidden in
// the tray, window open, hidden again after closing, and a hidden tray soak.
// Sums every process in Lilt's child tree and reports working set, private
// memory, Task Manager-style private working set and CPU.
//
// Usage: node scripts/benchmark.mjs [--soak-seconds 180]
// Writes build/benchmark.json and prints a compact table. Uses an isolated
// port, data folder and instance suffix, so a running Lilt is not touched.
import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { cpus, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const distExe = join(root, 'dist', 'Lilt.exe');
if (!existsSync(distExe)) {
  console.error('dist/Lilt.exe is missing. Run npm run package first.');
  process.exit(1);
}
const soakArg = process.argv.indexOf('--soak-seconds');
const soakSeconds = soakArg !== -1 ? Math.max(0, Number(process.argv[soakArg + 1]) || 0) : 180;
const port = Number(process.env.LILT_BENCH_PORT || 44021);
const suffix = process.env.LILT_BENCH_SUFFIX || 'bench';
const base = join(tmpdir(), `lilt-bench-${suffix}`);
const appDir = join(base, 'app');
const target = join(appDir, 'Lilt.exe');
const dataDir = join(base, 'data');
const backupDir = join(base, 'backups');
const env = {
  ...process.env,
  LILT_DATA_DIR: dataDir,
  LILT_BACKUP_DIR: backupDir,
  LILT_PORT: String(port),
  LILT_INSTANCE_SUFFIX: suffix,
};
for (const key of ['WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS', 'LILT_NO_OPEN', 'LILT_UPDATE_API_URL']) delete env[key];
const localAppData = process.env.LOCALAPPDATA || env.LOCALAPPDATA || join(process.env.USERPROFILE || '.', 'AppData', 'Local');
const psHelper = join(base, 'tree.ps1');
const resultPath = join(root, 'build', 'benchmark.json');

rmSync(base, { recursive: true, force: true });
rmSync(join(localAppData, 'Lilt', `WebView2-${suffix}`), { recursive: true, force: true });
rmSync(join(localAppData, 'Lilt', `updates-${suffix}`), { recursive: true, force: true });
mkdirSync(appDir, { recursive: true });
copyFileSync(distExe, target);

writeFileSync(psHelper, `
param([int]$rootPid, [string]$action = 'tree')
if ($action -eq 'close') {
  Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class BenchWin {
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);
}
"@
  $p = Get-Process -Id $rootPid -ErrorAction SilentlyContinue
  if ($p -and $p.MainWindowHandle -ne 0) { [BenchWin]::PostMessage($p.MainWindowHandle, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero) | Out-Null; 'sent' } else { 'no-window' }
  exit 0
}
$all = Get-CimInstance Win32_Process
$ids = New-Object 'System.Collections.Generic.HashSet[int]'
[void]$ids.Add($rootPid)
$changed = $true
while ($changed) {
  $changed = $false
  foreach ($p in $all) {
    $par = [int]$p.ParentProcessId
    $pid2 = [int]$p.ProcessId
    if ($ids.Contains($par) -and -not $ids.Contains($pid2)) { [void]$ids.Add($pid2); $changed = $true }
  }
}
$perf = @{}
try {
  foreach ($pp in (Get-CimInstance Win32_PerfFormattedData_PerfProc_Process -ErrorAction SilentlyContinue)) { $perf[[int]$pp.IDProcess] = [double]$pp.WorkingSetPrivate }
} catch { }
$rows = @()
foreach ($id in $ids) {
  $gp = Get-Process -Id $id -ErrorAction SilentlyContinue
  if ($gp) {
    $pws = if ($perf.ContainsKey([int]$gp.Id)) { [math]::Round($perf[[int]$gp.Id] / 1MB, 1) } else { [math]::Round($gp.PrivateMemorySize64 / 1MB, 1) }
    $rows += [pscustomobject]@{ Name = $gp.ProcessName; PID = $gp.Id; WS = [math]::Round($gp.WorkingSet64 / 1MB, 1); Private = [math]::Round($gp.PrivateMemorySize64 / 1MB, 1); PrivateWS = $pws; CPU = [math]::Round($gp.TotalProcessorTime.TotalSeconds, 3) }
  }
}
ConvertTo-Json -InputObject $rows -Compress
`, 'utf8');

const logicalCpus = cpus().length;
const sleep = (ms) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms));
function sample(hostPid) {
  const out = spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', psHelper, String(hostPid)], { encoding: 'utf8' });
  const parsed = JSON.parse((out.stdout || '[]').trim() || '[]');
  const list = Array.isArray(parsed) ? parsed : [parsed];
  return {
    at: new Date().toISOString(),
    rows: list,
    totals: {
      wsMb: Math.round(list.reduce((sum, row) => sum + row.WS, 0) * 10) / 10,
      privateMb: Math.round(list.reduce((sum, row) => sum + row.Private, 0) * 10) / 10,
      privateWorkingSetMb: Math.round(list.reduce((sum, row) => sum + (row.PrivateWS ?? row.Private), 0) * 10) / 10,
      cpuSeconds: Math.round(list.reduce((sum, row) => sum + row.CPU, 0) * 1000) / 1000,
      processes: list.length,
      webview2: list.filter((row) => row.Name === 'msedgewebview2').length,
    },
  };
}
async function waitHealth() {
  for (let i = 0; i < 160; i++) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/api/health`);
      if (response.ok) return await response.json();
    } catch {
      // keep waiting while the backend starts
    }
    await sleep(250);
  }
  throw new Error('Lilt did not become healthy on the benchmark port.');
}
async function windowHandle(pid) {
  const out = spawnSync('powershell.exe', ['-NoProfile', '-Command', `(Get-Process -Id ${pid} -ErrorAction SilentlyContinue).MainWindowHandle`], { encoding: 'utf8' });
  return Number((out.stdout || '0').trim());
}
function cpuSummary(before, after) {
  const seconds = (Date.parse(after.at) - Date.parse(before.at)) / 1000;
  const delta = after.totals.cpuSeconds - before.totals.cpuSeconds;
  const oneCore = (delta / seconds) * 100;
  return {
    intervalSeconds: Math.round(seconds * 10) / 10,
    cpuSeconds: Math.round(delta * 1000) / 1000,
    pctOfOneCore: Math.round(oneCore * 1000) / 1000,
    pctOfAllCores: Math.round((oneCore / logicalCpus) * 10000) / 10000,
  };
}
function printState(label, state) {
  console.log(`${label.padEnd(19)} WS ${String(state.totals.wsMb).padStart(6)} MB | PrivateWS ${String(state.totals.privateWorkingSetMb).padStart(6)} MB | Private ${String(state.totals.privateMb).padStart(6)} MB | procs ${state.totals.processes} (WebView2 ${state.totals.webview2})`);
}
function printCpu(label, cpu) {
  console.log(`${label.padEnd(19)} ${cpu.cpuSeconds} CPU-s / ${cpu.intervalSeconds}s = ${cpu.pctOfOneCore}% of one core (${cpu.pctOfAllCores}% of all ${logicalCpus} logical CPUs)`);
}

const results = { startedAt: new Date().toISOString(), soakSeconds, logicalCpus, states: {}, cpu: {}, notes: [] };
const host = spawn(target, ['--tray'], { env, stdio: 'ignore' });
host.on('error', (error) => {
  results.error = `Could not start Lilt: ${error.message}`;
});
results.hostPid = host.pid;
try {
  results.health = await waitHealth();
  console.log(`Benchmarking Lilt ${results.health.version} on ${logicalCpus} logical CPUs, soak ${soakSeconds}s`);

  await sleep(15000);
  let before = sample(host.pid);
  await sleep(60000);
  let after = sample(host.pid);
  results.states.hiddenFresh = after;
  results.cpu.hiddenFresh = cpuSummary(before, after);
  printState('hidden fresh', after);
  printCpu('hidden fresh', results.cpu.hiddenFresh);

  spawnSync(target, [], { env, stdio: 'ignore' });
  for (let i = 0; i < 80; i++) {
    if ((await windowHandle(host.pid)) !== 0) break;
    await sleep(250);
  }
  await sleep(18000);
  before = sample(host.pid);
  await sleep(60000);
  after = sample(host.pid);
  results.states.openWindow = after;
  results.cpu.openWindow = cpuSummary(before, after);
  printState('window open', after);
  printCpu('window open', results.cpu.openWindow);

  spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', psHelper, String(host.pid), 'close'], { encoding: 'utf8' });
  await sleep(8000);
  before = sample(host.pid);
  await sleep(60000);
  after = sample(host.pid);
  results.states.hiddenAfterClose = after;
  results.cpu.hiddenAfterClose = cpuSummary(before, after);
  printState('hidden after close', after);
  printCpu('hidden after close', results.cpu.hiddenAfterClose);

  if (soakSeconds > 0) {
    before = sample(host.pid);
    await sleep(soakSeconds * 1000);
    after = sample(host.pid);
    results.states.hiddenSoak = after;
    results.cpu.hiddenSoak = cpuSummary(before, after);
    printState(`hidden ${soakSeconds}s soak`, after);
    printCpu(`hidden ${soakSeconds}s soak`, results.cpu.hiddenSoak);
  }
  results.finishedAt = new Date().toISOString();
} catch (error) {
  results.error = error instanceof Error ? error.stack : String(error);
  console.error(results.error);
} finally {
  try { spawnSync(target, ['--quit'], { env, stdio: 'ignore' }); } catch { /* ignore */ }
  await sleep(2000);
  mkdirSync(dirname(resultPath), { recursive: true });
  writeFileSync(resultPath, JSON.stringify(results, null, 2), 'utf8');
  console.log(`Saved ${resultPath}`);
  rmSync(base, { recursive: true, force: true });
  rmSync(join(localAppData, 'Lilt', `WebView2-${suffix}`), { recursive: true, force: true });
  rmSync(join(localAppData, 'Lilt', `updates-${suffix}`), { recursive: true, force: true });
  process.exit(results.error ? 1 : 0);
}
