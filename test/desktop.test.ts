import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

const readSource = (relativePath: string) => readFileSync(resolve(import.meta.dirname, '..', relativePath), 'utf8');

test('the desktop host runs as a normal user, never as administrator', () => {
  const manifest = readSource('src/desktop/app.manifest');
  assert.match(manifest, /<requestedExecutionLevel level="asInvoker" uiAccess="false" \/>/);
  assert.doesNotMatch(manifest, /requireAdministrator|highestAvailable/);
  // Start with Windows is a per-user Run entry, not a machine-wide change.
  const support = readSource('src/desktop/HostSupport.cs');
  assert.match(support, /Registry\.CurrentUser\.CreateSubKey\(RunKey\)/);
  assert.match(support, /Software\\Microsoft\\Windows\\CurrentVersion\\Run/);
  assert.doesNotMatch(support, /LocalMachine|HKLM/);
});

test('the packaged exe is a windowless WinForms/WebView2 tray host around the Node backend', () => {
  const program = readSource('src/desktop/Program.cs');
  const app = readSource('src/desktop/LiltApplication.cs');
  const browser = readSource('src/desktop/BrowserWindow.cs');
  const support = readSource('src/desktop/HostSupport.cs');
  const packager = readSource('scripts/package.mjs');
  const webview = readSource('scripts/webview2.mjs');

  // Build: GUI subsystem host (no console), embedded backend + WebView2 files.
  assert.match(packager, /'\/target:winexe'/);
  assert.match(packager, /'\/platform:x64'/);
  assert.match(packager, /ensureWebView2\(root\)/);
  assert.match(packager, /`\/resource:\$\{backendPath\},lilt\.backend\.exe`/);
  assert.match(packager, /lilt\.webview2\.core\.dll/);
  assert.match(packager, /lilt\.webview2\.winforms\.dll/);
  assert.match(packager, /lilt\.webview2\.loader\.dll/);
  assert.match(packager, /THIRD-PARTY-NOTICES\.txt/);
  assert.match(packager, /app\.manifest/);
  assert.match(webview, /WEBVIEW2_VERSION = '/);
  assert.match(webview, /WEBVIEW2_SHA256 = '/);
  assert.match(webview, /api\.nuget\.org/);

  // Host: extracts its embedded backend/DLLs, resolves WebView2 assemblies from there.
  for (const resource of ['lilt.backend.exe', 'lilt.webview2.core.dll', 'lilt.webview2.winforms.dll', 'lilt.webview2.loader.dll']) {
    assert.ok(program.includes(`Extract("${resource}"`), `Program.cs extracts ${resource}`);
  }
  assert.match(program, /AssemblyResolve \+= EmbeddedAssemblies\.Resolve/);
  assert.match(program, /Microsoft\.Web\.WebView2\.Core\.dll/);
  assert.match(program, /Microsoft\.Web\.WebView2\.WinForms\.dll/);
  assert.match(browser, /SetLoaderDllFolderPath/);
  assert.match(browser, /EnsureCoreWebView2Async/);
  assert.match(browser, /NewWindowRequested/);
  assert.match(browser, /NavigationStarting/);

  // Backend is hidden and stopped through the API, with a kill only as fallback.
  assert.match(support, /CreateNoWindow = true/);
  assert.match(support, /RedirectStandardOutput = true/);
  assert.match(support, /LILT_PORT/);
  assert.match(support, /LILT_PARENT_PID/);
  assert.match(support, /\/api\/app\/quit/);
  assert.match(support, /WaitForExit\(6000\)/);
  assert.match(support, /\/api\/health/);

  // Single instance, tray menu, close-to-tray, clean quit.
  assert.match(program, /Local\\\\LiltDesktopApp/);
  assert.match(program, /--quit/);
  assert.match(program, /ShowEventName/);
  assert.match(app, /Start with Windows/);
  assert.match(app, /Pause Discord presence/);
  assert.match(app, /Resume Discord presence/);
  assert.match(app, /\/api\/presence\/pause/);
  assert.match(app, /\/api\/discord\/reconnect/);
  assert.match(app, /Open in browser/);
  assert.match(app, /Quit Lilt/);
  assert.match(app, /--tray/);
  assert.match(app, /--browser/);
  assert.match(app, /--tray"\)/);
  assert.match(browser, /e\.CloseReason == CloseReason\.WindowsShutDown/);
  assert.match(browser, /CloseReason\.UserClosing/);
  assert.doesNotMatch(browser, /TaskManagerClosing/);
  assert.match(browser, /e\.Cancel = true;\s*Hide\(\)/);
});

test('the background service watches its parent and can be asked to quit cleanly', () => {
  const main = readSource('src/main.ts');
  assert.match(main, /LILT_PARENT_PID/);
  assert.match(main, /isProcessAlive\(parentPid\)/);
  assert.match(main, /onQuitRequested: \(\) => shutdown\(0\)/);
  assert.match(main, /The Lilt window closed; stopping the background service/);
  const parent = readSource('src/parent.ts');
  assert.match(parent, /process\.kill\(pid, 0\)/);
});
