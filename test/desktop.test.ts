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
  assert.match(packager, /`\/resource:\$\{mediaOut\},lilt\.media\.exe`/);
  assert.match(packager, /LiltMedia\.exe/);
  assert.match(packager, /src\/media\/Program\.cs/);
  assert.match(packager, /lilt\.webview2\.core\.dll/);
  assert.match(packager, /lilt\.webview2\.winforms\.dll/);
  assert.match(packager, /lilt\.webview2\.loader\.dll/);
  assert.match(packager, /THIRD-PARTY-NOTICES\.txt/);
  assert.match(packager, /app\.manifest/);
  assert.match(webview, /WEBVIEW2_VERSION = '/);
  assert.match(webview, /WEBVIEW2_SHA256 = '/);
  assert.match(webview, /api\.nuget\.org/);

  // The low-memory native Spotify helper replaces the PowerShell polling loop.
  const media = readSource('src/media/Program.cs');
  assert.match(media, /GlobalSystemMediaTransportControlsSessionManager/);
  assert.match(media, /TryTogglePlayPauseAsync/);
  assert.match(media, /TrySkipNextAsync/);
  assert.match(media, /TrySkipPreviousAsync/);
  assert.match(media, /TryChangePlaybackPositionAsync/);
  assert.match(media, /Console\.In\.ReadLine/);
  assert.match(media, /stdin/i);

  // Host: extracts its embedded backend/DLLs, resolves WebView2 assemblies from there.
  for (const resource of ['lilt.backend.exe', 'lilt.media.exe', 'lilt.webview2.core.dll', 'lilt.webview2.winforms.dll', 'lilt.webview2.loader.dll']) {
    assert.ok(program.includes(`Extract("${resource}"`), `Program.cs extracts ${resource}`);
  }
  assert.match(program, /--startup/);
  assert.match(program, /--apply-update/);
  assert.match(program, /SelfUpdater\.ApplyUpdate/);
  // A copy launched from a browser must ignore test/instance variables that
  // browser may have inherited from a development parent.
  assert.match(program, /SanitizeBrowserInheritedEnvironment\(\)/);
  assert.match(program, /CreateToolhelp32Snapshot/);
  assert.match(program, /lower == "brave\.exe"/);
  assert.match(program, /"LILT_DATA_DIR", "LILT_BACKUP_DIR", "LILT_PORT", "LILT_INSTANCE_SUFFIX"/);
  assert.match(program, /Environment\.SetEnvironmentVariable\(names\[i\], null\)/);
  assert.match(support, /class SelfUpdater/);
  assert.match(support, /File\.Replace\(temp, target, backup, true\)/);
  assert.match(support, /File\.Move\(target, backup\)/, 'ReplaceFile fallback moves the old exe aside instead of deleting it');
  assert.match(support, /File\.Move\(backup, target\)/, 'fallback restores the old exe when installing the new one fails');
  assert.doesNotMatch(support, /if \(File\.Exists\(target\)\) File\.Delete\(target\);\s*File\.Move\(temp, target\)/);
  const updater = support.slice(support.indexOf('internal static class SelfUpdater'));
  assert.doesNotMatch(updater, /APPDATA|ApplicationData|config\.json|statistics\.db/i, 'the updater never touches settings or statistics');
  assert.match(program, /AssemblyResolve \+= EmbeddedAssemblies\.Resolve/);
  assert.match(program, /Microsoft\.Web\.WebView2\.Core\.dll/);
  assert.match(program, /Microsoft\.Web\.WebView2\.WinForms\.dll/);
  assert.match(browser, /SetLoaderDllFolderPath/);
  assert.match(browser, /EnsureCoreWebView2Async/);
  assert.doesNotMatch(browser, /msSmartScreenProtection/, 'WebView2 keeps SmartScreen protection enabled');
  assert.doesNotMatch(browser, /--disable-features/, 'no security-related Chromium feature is disabled');
  assert.match(browser, /--disable-background-networking/);
  assert.match(browser, /--single-process --disable-gpu/, 'the local dashboard runs in one browser process with software rendering to meet the visible-window memory target');
  assert.match(browser, /NewWindowRequested/);
  assert.match(browser, /NavigationStarting/);

  // Backend is hidden and stopped through the API, with a kill only as fallback.
  assert.match(support, /CreateNoWindow = true/);
  assert.match(support, /RedirectStandardOutput = true/);
  assert.match(support, /LILT_PORT/);
  assert.match(support, /LILT_PARENT_PID/);
  assert.match(support, /LILT_HOSTED/);
  assert.match(support, /LILT_MEDIA_HELPER/);
  assert.match(support, /LILT_UPDATE_CHECK/);
  assert.match(support, /info\.EnvironmentVariables\["NODE_OPTIONS"\] = "--max-old-space-size=80"/, 'the backend runs with a modest V8 heap cap to stay flat during tray soaks');
  assert.match(support, /\/api\/app\/stop/);
  assert.match(support, /WaitForExit\(6000\)/);
  assert.match(support, /\/api\/health/);
  // Browser launches strip test/isolated LILT_* variables so a download opened
  // from `Open in browser` can never inherit a temporary data folder or port.
  assert.match(support, /class ShellOpen/);
  assert.match(support, /key\.StartsWith\("LILT_", StringComparison\.OrdinalIgnoreCase\)/);
  assert.match(support, /info\.EnvironmentVariables\.Remove\(key\)/);
  assert.match(browser, /ShellOpen\.Url/);
  assert.match(app, /ShellOpen\.Url/);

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
  assert.match(browser, /CloseReason\.ApplicationExitCall/);
  assert.doesNotMatch(browser, /TaskManagerClosing/);
  assert.match(browser, /e\.Cancel = true;\s*Hide\(\)/);

  // Minimizing sends Lilt to the tray; hiding tears WebView2 down completely
  // and reopening the window creates a fresh one.
  assert.match(browser, /WindowState == FormWindowState\.Minimized/);
  assert.match(app, /disposeWindowTimer/);
  assert.match(app, /DisposeHiddenWindow\(\)/);
  assert.match(app, /hidden\.AllowClose = true;\s*hidden\.Close\(\);/);
  assert.match(app, /WebView2 released/);

  // Tray controls (track info + direct playback buttons), status tooltip,
  // update notifications and crash recovery.
  assert.match(app, /trackItem\.Text = snapshot\.Playing/);
  assert.match(app, /playPauseItem\.Text = snapshot\.IsPlaying \? "Pause" : "Play"/);
  assert.match(app, /\/api\/playback\/control/);
  assert.match(app, /\/api\/host/);
  assert.match(app, /TryRestartBackend\(\)/);
  assert.match(app, /Restarting background service \(attempt/);
  assert.match(app, /Update available: Lilt/);
  assert.match(app, /Start with Windows/);
  assert.match(app, /Check for updates/);
  assert.match(app, /--apply-update/);
  assert.match(app, /\/api\/update\/plan/);
  assert.match(app, /\/api\/update\/cancel-install/);
  assert.match(app, /quitRequested/);

  // Desktop extras: native mini-player, tray toggles, track-change
  // notifications and optional global shortcuts.
  assert.match(packager, /HostWidgets\.cs/);
  assert.match(packager, /ArtworkPolicy\.cs/);
  assert.match(app, /Compact mini-player/);
  assert.match(app, /Track-change notifications/);
  assert.match(app, /ApplyMiniPlayer\(/);
  assert.match(app, /ShowTrackToast\(/);
  assert.match(app, /ApplyShortcuts\(/);
  assert.match(app, /\/api\/config/);
  assert.match(app, /\/api\/host/);
  const widgets = readSource('src/desktop/HostWidgets.cs');
  assert.match(widgets, /class HostSnapshot/);
  assert.match(widgets, /class ArtworkLoader/);
  assert.match(widgets, /class MiniPlayerForm/);
  assert.match(widgets, /class TrackToast/);
  assert.match(widgets, /class HotkeyManager/);
  // The native widgets follow the Customize accent palette.
  const appSource = readSource('src/app.ts');
  assert.match(appSource, /accent: this\.config\.accent/);
  assert.match(widgets, /snapshot\.Accent = MiniJson\.GetString\(body, "accent"\) \?\? "coral"/);
  assert.match(widgets, /struct AccentPalette/);
  for (const accent of ['violet', 'mint', 'amber', 'sky']) {
    assert.ok(widgets.includes(`case "${accent}":`), `AccentPalette covers ${accent}`);
  }
  assert.match(widgets, /palette = AccentPalette\.For\(snapshot\.Accent\)/);
  assert.match(app, /toast\.Present\(snapshot\.Title, snapshot\.Artist, url, cached, lift, snapshot\.Accent\)/);
  assert.match(widgets, /private const float LogicalWidth = 384f/);
  assert.match(widgets, /private const float LogicalHeight = 140f/);
  // Compact 34 px play button below the artist line, with the transport row
  // centred in the text column and a clear 42x44 hit area.
  assert.match(widgets, /new RectangleF\(230f \* s, 75f \* s, 34f \* s, 34f \* s\)/);
  assert.match(widgets, /new RectangleF\(226f, 70f, 42f, 44f\)/);
  assert.match(widgets, /new RectangleF\(197f \* s, 79f \* s, 26f \* s, 26f \* s\)/);
  assert.match(widgets, /new RectangleF\(271f \* s, 79f \* s, 26f \* s, 26f \* s\)/);
  // Progress spans the full text column with elapsed/total time labels either
  // side; the track starts at y=123 with 13 px below it before the 140 px edge.
  assert.match(widgets, /new RectangleF\(progressX \* s, 123f \* s, progressWidth \* s, 4f \* s\)/);
  assert.match(widgets, /float progressX = hasDuration \? 168f : TextX/);
  assert.match(widgets, /float progressWidth = hasDuration \? 158f : \(RightEdge - TextX\)/);
  // Rounded corners come from DWM on Windows 11 (no outline stroke on the
  // edge) and only fall back to a rounded region where DWM ignores it.
  assert.match(widgets, /class TrackToast/);
  assert.match(widgets, /private const float LogicalWidth = 368f/);
  assert.match(widgets, /private const float LogicalHeight = 96f/);
  assert.equal(widgets.includes('StrokeRound(g, new RectangleF(0.5f'), false, 'no border stroke around the widgets');
  assert.match(widgets, /public void Present\(string newTitle, string newArtist, string url, Image ownedImage, int lift, string accent\)/);
  assert.match(widgets, /RegisterHotKey\(/);
  assert.match(widgets, /UnregisterHotKey\(/);
  assert.match(widgets, /ModControl \| ModAlt/);
  assert.match(widgets, /TopMost = true/, 'the mini-player and toast stay above other windows');
  assert.match(widgets, /WS_EX_NOACTIVATE/, 'track-change notifications never steal focus');
  assert.match(widgets, /ShowWithoutActivation/);
  // Artwork ownership and download hardening: evicted cache entries are
  // disposed, callers get owned clones, failed URLs are bounded and expire,
  // redirects are checked manually and stay on HTTPS, and oversized images are
  // rejected before decoding where the header is recognised.
  const artworkPolicy = readSource('src/desktop/ArtworkPolicy.cs');
  assert.match(artworkPolicy, /"https:\/\/"/, 'only https cover art is downloaded for the native widgets');
  assert.match(widgets, /MaxEntries = 8/);
  // Both native widgets rescale themselves when dragged to a monitor with a different DPI.
  assert.equal((widgets.match(/private const int WmDpiChanged = 0x02E0;/g) ?? []).length, 2, 'mini-player and toast both handle per-monitor DPI changes');
  assert.match(widgets, /ClampToWorkingArea\(\)/);
  assert.match(widgets, /if \(Visible\) PositionToast\(\);/);
  assert.match(artworkPolicy, /class ArtworkPolicy/);
  assert.match(artworkPolicy, /MaxArtworkBytes = 6 \* 1024 \* 1024/);
  assert.match(artworkPolicy, /MaxFailedEntries = 64/);
  assert.match(artworkPolicy, /FailedUrlTtl = TimeSpan\.FromMinutes\(5\)/);
  assert.match(artworkPolicy, /MaxRedirects = 3/);
  assert.match(artworkPolicy, /MaxArtworkDimension = 4096/);
  assert.match(artworkPolicy, /MaxArtworkPixels = 16L \* 1000 \* 1000/);
  assert.match(artworkPolicy, /TryReadDimensions\(/);
  assert.match(artworkPolicy, /class ArtworkFailureCache/);
  assert.match(widgets, /TakeCachedCopy\(string url\)/);
  assert.match(widgets, /evicted\.Dispose\(\)/);
  assert.match(widgets, /old\.Dispose\(\)/);
  assert.match(widgets, /lru\.AddFirst\(url\)/);
  assert.match(widgets, /lru\.RemoveLast\(\)/);
  assert.match(widgets, /ArtworkPolicy\.TryReadDimensions\(bytes/);
  assert.match(widgets, /ArtworkPolicy\.EnsureDimensions\(source\.Width, source\.Height\)/);
  assert.match(widgets, /failed\.Remember\(url\)/);
  assert.match(widgets, /failed\.Contains\(url\)/);
  assert.match(widgets, /request\.AllowAutoRedirect = false/);
  assert.match(widgets, /ArtworkPolicy\.ResolveRedirect\(current, response\.Headers\["Location"\]\)/);
  assert.match(widgets, /public bool SetArtwork\(string url, Image image\)/);
  assert.match(app, /TakeCachedArtwork\(url\)/);
  assert.doesNotMatch(app, /artworkLoader\.Cached\(/, 'widgets own copies instead of borrowing cache bitmaps');
  assert.match(widgets, /GetDouble\(body, "positionMs"/);
  assert.match(support, /public static double GetDouble\(/);
  assert.doesNotMatch(app, /playbackMenu/, 'playback controls are direct tray items, not a submenu');
  assert.doesNotMatch(widgets, /WebView2|CoreWebView2|Microsoft\.Web\.WebView2/, 'the widgets add no browser processes or WebView2');
});

test('the background service watches its parent and can be asked to quit cleanly', () => {
  const main = readSource('src/main.ts');
  assert.match(main, /LILT_PARENT_PID/);
  assert.match(main, /isProcessAlive\(parentPid\)/);
  assert.match(main, /onQuitRequested: \(\) => shutdown\(0\)/);
  const app = readSource('src/app.ts');
  const server = readSource('src/server/server.ts');
  assert.match(app, /controlPlayback/);
  assert.match(app, /checkForUpdates/);
  assert.match(app, /downloadUpdate/);
  assert.match(app, /installUpdate/);
  assert.match(server, /\/api\/playback\/control/);
  assert.match(server, /\/api\/update\/check/);
  assert.match(server, /\/api\/update\/download/);
  assert.match(server, /\/api\/update\/install/);
  assert.match(server, /\/api\/app\/stop/);
  assert.match(main, /The Lilt window closed; stopping the background service/);
  const parent = readSource('src/parent.ts');
  assert.match(parent, /process\.kill\(pid, 0\)/);
});
