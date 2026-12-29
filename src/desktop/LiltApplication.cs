using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.Text;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

namespace LiltDesktop
{
    /// <summary>
    /// The tray icon and lifetime of the desktop app. It starts the hidden
    /// background service, lazily creates the WebView2 window, keeps running
    /// when the window is closed, and quits cleanly through the tray menu.
    /// </summary>
    internal sealed class LiltApplication : ApplicationContext
    {
        private readonly string appDir;
        private readonly string localBase;
        private readonly EventWaitHandle showEvent;
        private readonly EventWaitHandle quitEvent;
        private readonly string dataDir;
        private readonly string webViewDataDir;
        private readonly string updateDir;
        private readonly string dashboardUrl;
        private readonly int port;
        private readonly Icon appIcon;
        private readonly NotifyIcon tray;
        private readonly ContextMenuStrip menu;
        private readonly ToolStripMenuItem openItem;
        private readonly ToolStripMenuItem trackItem;
        private readonly ToolStripMenuItem playPauseItem;
        private readonly ToolStripMenuItem nextTrackItem;
        private readonly ToolStripMenuItem previousTrackItem;
        private readonly ToolStripMenuItem pauseItem;
        private readonly ToolStripMenuItem miniPlayerItem;
        private readonly ToolStripMenuItem notifyItem;
        private readonly ToolStripMenuItem reconnectItem;
        private readonly ToolStripMenuItem browserItem;
        private readonly ToolStripMenuItem startupItem;
        private readonly ToolStripMenuItem updateItem;
        private readonly ToolStripMenuItem quitItem;
        private readonly System.Windows.Forms.Timer timer;
        private readonly System.Windows.Forms.Timer startupTimer;
        private readonly System.Windows.Forms.Timer disposeWindowTimer;
        // Artwork downloads, the mini-player and hotkeys are created only when a
        // feature needs them, so a tray-only session stays as lean as before.
        private Control dispatcher;
        private ArtworkLoader artworkLoader;
        private HotkeyManager hotkeys;
        private MiniPlayerForm miniPlayer;
        private TrackToast toast;
        private BackendService backend;
        private BrowserWindow window;
        private bool backendRunning;
        private bool isPaused;
        private bool exiting;
        private bool browserFallback;
        private bool browserFallbackExplained;
        private bool closeHintShown;
        private bool startupFailed;
        private bool pendingShow;
        private bool pendingBrowser;
        private bool updating;
        private int backendRestartAttempts;
        private int nextBackendRestartAt;
        private bool backendRestartBalloonShown;
        private bool hostPollInitialized;
        private bool hostWasPlaying;
        private string hostLastTrack = "";
        private string lastUpdateVersion = "";
        private string shortcutsSignature = "";
        private string lastShortcutFailure = "";

        public LiltApplication(string[] args, string appDir, string localBase, EventWaitHandle showEvent, EventWaitHandle quitEvent)
        {
            this.appDir = appDir;
            this.localBase = localBase;
            this.showEvent = showEvent;
            this.quitEvent = quitEvent;
            this.dataDir = HostPaths.DataDir();
            HostLog.Init(this.dataDir);

            // A test/development instance suffix also gets its own WebView2 profile,
            // so it can run beside an installed Lilt without sharing the browser cache.
            string webViewDirName = "WebView2";
            string updateDirName = "updates";
            string suffix = Environment.GetEnvironmentVariable("LILT_INSTANCE_SUFFIX");
            if (!string.IsNullOrEmpty(suffix))
            {
                StringBuilder safe = new StringBuilder();
                for (int i = 0; i < suffix.Length && safe.Length < 32; i++)
                {
                    char c = suffix[i];
                    if (char.IsLetterOrDigit(c) || c == '-' || c == '_') safe.Append(c);
                }
                if (safe.Length > 0)
                {
                    webViewDirName = "WebView2-" + safe.ToString();
                    updateDirName = "updates-" + safe.ToString();
                }
            }
            this.webViewDataDir = Path.Combine(localBase, webViewDirName);
            this.updateDir = Path.Combine(localBase, updateDirName);

            bool startInBrowser = HasFlag(args, "--browser");
            bool startHidden = startInBrowser || HasFlag(args, "--tray") || HasFlag(args, "--minimized") || HasFlag(args, "--no-open")
                || string.Equals(Environment.GetEnvironmentVariable("LILT_NO_OPEN"), "1", StringComparison.Ordinal);

            this.appIcon = LoadAppIcon();
            this.port = PortChooser.Choose();
            this.dashboardUrl = "http://127.0.0.1:" + port.ToString(CultureInfo.InvariantCulture);
            HostLog.Write("Lilt desktop " + HostInfo.Version + " starting (port " + port.ToString(CultureInfo.InvariantCulture)
                + (startHidden ? ", hidden" : "") + (startInBrowser ? ", browser mode" : "") + ").");

            this.menu = new ContextMenuStrip();
            this.openItem = new ToolStripMenuItem("Open Lilt");
            try { this.openItem.Font = new Font(this.openItem.Font, FontStyle.Bold); } catch { }
            this.openItem.Click += delegate { ShowMainWindow(null); };
            this.menu.Items.Add(this.openItem);
            this.menu.Items.Add(new ToolStripSeparator());

            // Current track, then direct playback controls.
            this.trackItem = new ToolStripMenuItem("Nothing playing right now");
            this.trackItem.Click += delegate { ShowMainWindow(null); };
            this.menu.Items.Add(this.trackItem);
            this.playPauseItem = new ToolStripMenuItem("Play");
            this.playPauseItem.Enabled = false;
            this.playPauseItem.Click += delegate { SendPlayback("playPause"); };
            this.nextTrackItem = new ToolStripMenuItem("Next track");
            this.nextTrackItem.Enabled = false;
            this.nextTrackItem.Click += delegate { SendPlayback("next"); };
            this.previousTrackItem = new ToolStripMenuItem("Previous track");
            this.previousTrackItem.Enabled = false;
            this.previousTrackItem.Click += delegate { SendPlayback("previous"); };
            this.menu.Items.Add(this.playPauseItem);
            this.menu.Items.Add(this.nextTrackItem);
            this.menu.Items.Add(this.previousTrackItem);

            this.menu.Items.Add(new ToolStripSeparator());
            this.pauseItem = new ToolStripMenuItem("Pause Discord presence");
            this.pauseItem.Click += delegate { TogglePresence(); };
            this.menu.Items.Add(this.pauseItem);
            this.miniPlayerItem = new ToolStripMenuItem("Compact mini-player");
            this.miniPlayerItem.CheckOnClick = false;
            this.miniPlayerItem.Click += delegate { SetConfigFromHost("miniPlayer", !miniPlayerItem.Checked); };
            this.menu.Items.Add(this.miniPlayerItem);
            this.notifyItem = new ToolStripMenuItem("Track-change notifications");
            this.notifyItem.CheckOnClick = false;
            this.notifyItem.Click += delegate { SetConfigFromHost("notifyTrackChange", !notifyItem.Checked); };
            this.menu.Items.Add(this.notifyItem);

            this.menu.Items.Add(new ToolStripSeparator());
            this.reconnectItem = new ToolStripMenuItem("Reconnect Discord");
            this.reconnectItem.Click += delegate { ReconnectDiscord(); };
            this.menu.Items.Add(this.reconnectItem);

            this.browserItem = new ToolStripMenuItem("Open in browser");
            this.browserItem.Click += delegate { OpenInBrowser(); };
            this.menu.Items.Add(this.browserItem);

            this.menu.Items.Add(new ToolStripSeparator());
            this.startupItem = new ToolStripMenuItem("Start with Windows");
            this.startupItem.Checked = StartupRegistry.IsEnabled();
            this.startupItem.Click += delegate { ToggleStartup(); };
            this.menu.Items.Add(this.startupItem);

            this.updateItem = new ToolStripMenuItem("Check for updates...");
            this.updateItem.Click += delegate { ShowSettingsWindow(); };
            this.menu.Items.Add(this.updateItem);
            this.menu.Opening += delegate
            {
                try { this.startupItem.Checked = StartupRegistry.IsEnabled(); } catch { }
            };

            this.menu.Items.Add(new ToolStripSeparator());
            this.quitItem = new ToolStripMenuItem("Quit Lilt");
            this.quitItem.Click += delegate { ExitApplication(); };
            this.menu.Items.Add(this.quitItem);

            this.tray = new NotifyIcon();
            this.tray.Icon = this.appIcon;
            this.tray.Text = "Lilt - lyrics on your Discord status";
            this.tray.ContextMenuStrip = this.menu;
            this.tray.Visible = true;
            // Left click opens the dashboard; right click opens the menu.
            this.tray.MouseUp += delegate(object sender, MouseEventArgs e)
            {
                if (e.Button == MouseButtons.Left) ShowMainWindow(null);
            };

            try { SystemEvents.SessionEnding += OnSessionEnding; } catch { }

            // WebView2 is torn down shortly after the window hides or minimizes.
            this.disposeWindowTimer = new System.Windows.Forms.Timer();
            this.disposeWindowTimer.Interval = 120;
            this.disposeWindowTimer.Tick += delegate
            {
                disposeWindowTimer.Stop();
                DisposeHiddenWindow();
            };

            this.timer = new System.Windows.Forms.Timer();
            this.timer.Interval = 500;
            this.timer.Tick += delegate { OnTimerTick(); };
            this.timer.Start();

            bool started = StartBackend();
            if (!started)
            {
                HostLog.Write("Background service failed to start.");
                startupFailed = true;
                pendingShow = false;
                pendingBrowser = false;
            }
            else
            {
                HostLog.Write("Background service ready at " + this.dashboardUrl);
                pendingShow = !startHidden;
                pendingBrowser = startInBrowser;
            }

            // Start the window and any startup browser once the WinForms message loop is running.
            this.startupTimer = new System.Windows.Forms.Timer();
            this.startupTimer.Interval = 60;
            this.startupTimer.Tick += delegate { OnStartupTimerTick(); };
            this.startupTimer.Start();
        }

        private static bool HasFlag(string[] args, string flag)
        {
            for (int i = 0; i < args.Length; i++)
            {
                if (string.Equals(args[i], flag, StringComparison.OrdinalIgnoreCase)) return true;
            }
            return false;
        }

        private static Icon LoadAppIcon()
        {
            try
            {
                Icon icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
                if (icon != null) return icon;
            }
            catch { }
            return SystemIcons.Application;
        }

        private void OnStartupTimerTick()
        {
            try { startupTimer.Stop(); } catch { }
            if (startupFailed)
            {
                MessageBox.Show(BackendFailureText(), HostInfo.WindowTitle, MessageBoxButtons.OK, MessageBoxIcon.Error);
                ExitApplication();
                return;
            }
            if (pendingShow)
            {
                pendingShow = false;
                ShowMainWindow(null);
            }
            else if (pendingBrowser)
            {
                pendingBrowser = false;
                OpenInBrowser();
            }
        }

        private bool StartBackend()
        {
            try
            {
                if (backend != null)
                {
                    try { backend.Stop(); } catch { }
                    try { backend.Dispose(); } catch { }
                    backend = null;
                }
                string backendExe = Path.Combine(appDir, "LiltBackend.exe");
                string helperExe = Path.Combine(appDir, "LiltMedia.exe");
                backend = new BackendService(backendExe, port, helperExe, updateDir);
                HostLog.Write("Starting background service: " + backendExe);
                backend.Start();
                if (!backend.WaitForHealthy(20000))
                {
                    string tail = backend.OutputTail;
                    HostLog.Write("Background service did not become healthy. " + tail.Replace("\r", " ").Replace("\n", " | "));
                    backendRunning = false;
                    return false;
                }
                backendRunning = true;
                isPaused = false;
                UpdatePauseText();
                return true;
            }
            catch (Exception ex)
            {
                HostLog.Write("Could not start background service: " + ex.Message);
                backendRunning = false;
                return false;
            }
        }

        private string BackendFailureText()
        {
            StringBuilder builder = new StringBuilder();
            builder.AppendLine("Lilt could not start its background service.");
            builder.AppendLine();
            string tail = backend != null ? backend.OutputTail : "";
            if (!string.IsNullOrEmpty(tail))
            {
                builder.AppendLine(tail);
                builder.AppendLine();
            }
            builder.Append("Details were saved to " + dataDir + "\\lilt.log and host.log.");
            return builder.ToString();
        }

        private bool EnsureBackendRunning()
        {
            if (backendRunning && backend != null && backend.IsRunning) return true;
            if (backend != null && backend.ExitedUnexpectedly) backend.ConsumeUnexpectedExit();
            backendRunning = false;
            bool ok = StartBackend();
            if (ok)
            {
                backendRestartAttempts = 0;
                backendRestartBalloonShown = false;
                if (window != null && !window.IsDisposed) window.LoadDashboard();
            }
            return ok;
        }

        private void ShowMainWindow(string fragment)
        {
            if (exiting || updating) return;
            if (!EnsureBackendRunning())
            {
                MessageBox.Show(BackendFailureText(), HostInfo.WindowTitle, MessageBoxButtons.OK, MessageBoxIcon.Error);
                return;
            }
            if (browserFallback)
            {
                OpenInBrowser();
                return;
            }
            try { disposeWindowTimer.Stop(); } catch { }
            string runtimeError;
            if (!WebView2Bootstrap.RuntimeAvailable(out runtimeError))
            {
                EnableBrowserFallback("The Microsoft Edge WebView2 Runtime is not installed. " + runtimeError);
                return;
            }
            string target = dashboardUrl + (fragment ?? "");
            if (window == null || window.IsDisposed)
            {
                try
                {
                    window = new BrowserWindow(
                        target,
                        webViewDataDir,
                        appIcon,
                        delegate(string message) { OnBrowserInitFailed(message); },
                        delegate { OnWindowHidden(); },
                        delegate { OnWindowsShutdown(); });
                }
                catch (Exception ex)
                {
                    window = null;
                    HostLog.Write("Could not create window: " + ex.Message);
                    EnableBrowserFallback("Lilt could not create its window: " + ex.Message);
                    return;
                }
            }
            else if (!string.IsNullOrEmpty(fragment))
            {
                window.NavigateTo(target);
            }
            window.Present();
        }

        private void OnBrowserInitFailed(string message)
        {
            HostLog.Write("WebView2 could not start: " + message);
            if (window != null)
            {
                try
                {
                    window.AllowClose = true;
                    window.Close();
                    window.Dispose();
                }
                catch { }
                window = null;
            }
            EnableBrowserFallback("Lilt could not open its built-in window: " + message);
        }

        /// <summary>If WebView2 cannot be used, keep every feature working in the default browser.</summary>
        private void EnableBrowserFallback(string reason)
        {
            if (browserFallback)
            {
                OpenInBrowser();
                return;
            }
            browserFallback = true;
            openItem.Text = "Open Lilt in browser";
            HostLog.Write("Falling back to the default browser: " + reason);
            OpenInBrowser();
            if (!browserFallbackExplained)
            {
                browserFallbackExplained = true;
                try
                {
                    MessageBox.Show(
                        "Lilt opened the dashboard in your default browser instead of its own window.\n\n" + reason
                        + "\n\nTo use the built-in window, install the Microsoft Edge WebView2 Runtime from "
                        + "https://developer.microsoft.com/microsoft-edge/webview2/\n\nThe tray icon still works: pause Discord presence, "
                        + "reconnect Discord, start with Windows, or quit.",
                        HostInfo.WindowTitle,
                        MessageBoxButtons.OK,
                        MessageBoxIcon.Information);
                }
                catch { }
            }
        }

        private void OnWindowHidden()
        {
            if (exiting) return;
            // The window hides first, then its WebView2 control is disposed so
            // Edge's browser/renderer processes exit while Lilt sits in the tray.
            try { disposeWindowTimer.Stop(); disposeWindowTimer.Start(); } catch { }
            if (!closeHintShown)
            {
                closeHintShown = true;
                ShowBalloon("Lilt is still running", "Lilt keeps your lyric on Discord in the background. Use the tray icon to reopen it or quit.", ToolTipIcon.Info);
            }
        }

        private void DisposeHiddenWindow()
        {
            BrowserWindow hidden = window;
            window = null;
            if (hidden == null) return;
            try
            {
                hidden.AllowClose = true;
                hidden.Close();
            }
            catch { }
            try { hidden.Dispose(); } catch { }
            HostLog.Write("Dashboard hidden to the tray; WebView2 released.");
        }

        private void OnWindowsShutdown()
        {
            HostLog.Write("Windows is shutting down; stopping background service.");
            ExitApplication();
        }

        private void OnSessionEnding(object sender, SessionEndingEventArgs e)
        {
            if (exiting) return;
            exiting = true;
            HostLog.Write("Windows session ending; stopping background service.");
            try { if (timer != null) timer.Stop(); } catch { }
            try { if (startupTimer != null) startupTimer.Stop(); } catch { }
            try { if (hotkeys != null) hotkeys.Dispose(); } catch { }
            try { if (backend != null) backend.Stop(); } catch { }
            backendRunning = false;
        }

        private void OnTimerTick()
        {
            if (exiting) return;
            bool show = false;
            bool quit = false;
            try { show = showEvent.WaitOne(0); } catch { }
            try { quit = quitEvent != null && quitEvent.WaitOne(0); } catch { }
            if (quit)
            {
                HostLog.Write("Quit requested by another launch.");
                ExitApplication();
                return;
            }
            if (!updating && backend != null && backend.ExitedUnexpectedly)
            {
                int code = backend.LastExitCode;
                backend.ConsumeUnexpectedExit();
                backendRunning = false;
                isPaused = false;
                UpdatePauseText();
                HostLog.Write("Background service exited unexpectedly (code " + code.ToString(CultureInfo.InvariantCulture) + ").");
                if (backendRestartAttempts < 5)
                {
                    backendRestartAttempts++;
                    nextBackendRestartAt = unchecked(Environment.TickCount + (backendRestartAttempts == 1 ? 1200 : 2500));
                    if (!backendRestartBalloonShown)
                    {
                        backendRestartBalloonShown = true;
                        ShowBalloon("Lilt is restarting", "The background service stopped unexpectedly. Restarting it now...", ToolTipIcon.Warning);
                    }
                }
                else
                {
                    ShowBalloon("Lilt stopped", "The background service stopped unexpectedly. Open Lilt to restart it.", ToolTipIcon.Warning);
                }
            }
            if (!updating && !backendRunning && backendRestartAttempts > 0 && backendRestartAttempts <= 5 && unchecked(Environment.TickCount - nextBackendRestartAt) >= 0)
            {
                TryRestartBackend();
            }
            if (show)
            {
                ShowMainWindow(null);
            }
            if (!updating && backendRunning && backend != null)
            {
                PollHost();
            }
        }

        private void TryRestartBackend()
        {
            HostLog.Write("Restarting background service (attempt " + backendRestartAttempts.ToString(CultureInfo.InvariantCulture) + " of 5).");
            if (StartBackend())
            {
                backendRestartAttempts = 0;
                backendRestartBalloonShown = false;
                HostLog.Write("Background service restarted; settings and statistics were kept.");
                if (window != null && !window.IsDisposed) window.LoadDashboard();
                ShowBalloon("Lilt is back", "The background service restarted. Your settings and statistics are intact.", ToolTipIcon.Info);
                PollHost();
                return;
            }
            if (backendRestartAttempts < 5)
            {
                backendRestartAttempts++;
                nextBackendRestartAt = unchecked(Environment.TickCount + 2500);
            }
            else
            {
                // Stop the automatic retry loop; opening the window calls
                // EnsureBackendRunning, which resets the counter on success.
                backendRestartAttempts = 6;
                nextBackendRestartAt = 0;
                HostLog.Write("Background service could not restart after 5 attempts.");
                ShowBalloon("Lilt stopped", "The background service could not restart. Open Lilt to try again.", ToolTipIcon.Warning);
            }
        }

        /// <summary>
        /// Reads the small host snapshot from the service: what is playing for
        /// the tray tooltip and playback buttons, "open on play", a dashboard
        /// quit request, update notifications, and whether an update is ready
        /// to swap.
        /// </summary>
        private void PollHost()
        {
            if (exiting || updating) return;
            HttpResult result = Http.Get(dashboardUrl + "/api/host", 800);
            if (!result.Ok || string.IsNullOrEmpty(result.Body)) return;
            string body = result.Body;

            if (MiniJson.GetBool(body, "quitRequested", false))
            {
                HostLog.Write("Quit requested from the dashboard.");
                ExitApplication();
                return;
            }

            ApplyHostSnapshot(HostSnapshot.Parse(body));

            string updateJson = MiniJson.GetObject(body, "update") ?? "";
            bool updateAvailable = MiniJson.GetBool(updateJson, "available", false);
            bool updateReady = MiniJson.GetBool(updateJson, "ready", false);
            bool installRequested = MiniJson.GetBool(updateJson, "installRequested", false);
            string updateVersion = MiniJson.GetString(updateJson, "version") ?? "";
            if (updateAvailable && updateVersion.Length > 0)
            {
                try { this.updateItem.Text = "Update available: Lilt " + updateVersion; } catch { }
                if (updateVersion != lastUpdateVersion)
                {
                    lastUpdateVersion = updateVersion;
                    ShowBalloon("Update available", "Lilt " + updateVersion + " is ready to download. Open Lilt to install it.", ToolTipIcon.Info);
                }
            }
            else
            {
                try { this.updateItem.Text = "Check for updates..."; } catch { }
            }
            if (installRequested && updateReady)
            {
                StartUpdate();
            }
        }

        /// <summary>
        /// Applies one /api/host snapshot to the tray menu, the optional
        /// mini-player, track-change notifications and the optional global
        /// shortcuts.
        /// </summary>
        private void ApplyHostSnapshot(HostSnapshot snapshot)
        {
            if (snapshot.PresencePaused != isPaused)
            {
                isPaused = snapshot.PresencePaused;
                UpdatePauseText();
            }

            string trackKey = snapshot.Title + "\u0001" + snapshot.Artist;
            if (!hostPollInitialized)
            {
                hostPollInitialized = true;
                hostWasPlaying = snapshot.Playing;
                hostLastTrack = trackKey;
            }
            else
            {
                bool trackChanged = snapshot.Playing && (!hostWasPlaying || trackKey != hostLastTrack);
                hostWasPlaying = snapshot.Playing;
                hostLastTrack = trackKey;
                if (trackChanged)
                {
                    if (snapshot.OpenOnPlay && window == null && !browserFallback)
                    {
                        ShowMainWindow(null);
                    }
                    if (snapshot.NotifyTrackChange)
                    {
                        ShowTrackToast(snapshot);
                    }
                }
            }

            try
            {
                this.tray.Text = snapshot.Playing
                    ? Truncate("Lilt - " + snapshot.Title + " - " + snapshot.Artist, 63)
                    : "Lilt - lyrics on your Discord status";
            }
            catch { }
            try
            {
                this.trackItem.Text = snapshot.Playing
                    ? Truncate(snapshot.Title + " \u2014 " + snapshot.Artist, 52)
                    : "Nothing playing right now";
                this.playPauseItem.Enabled = snapshot.Playing && snapshot.CanPlayPause;
                this.nextTrackItem.Enabled = snapshot.Playing && snapshot.CanNext;
                this.previousTrackItem.Enabled = snapshot.Playing && snapshot.CanPrevious;
                this.playPauseItem.Text = snapshot.IsPlaying ? "Pause" : "Play";
                this.miniPlayerItem.Checked = snapshot.MiniPlayer;
                this.notifyItem.Checked = snapshot.NotifyTrackChange;
            }
            catch { }

            ApplyMiniPlayer(snapshot);
            ApplyShortcuts(snapshot);
        }

        private void ApplyMiniPlayer(HostSnapshot snapshot)
        {
            if (snapshot.MiniPlayer && !exiting && !updating)
            {
                EnsureArtworkLoader();
                if (miniPlayer == null || miniPlayer.IsDisposed)
                {
                    miniPlayer = new MiniPlayerForm(
                        delegate(string action) { SendPlayback(action); },
                        delegate { ShowMainWindow(null); },
                        delegate
                        {
                            HostLog.Write("Mini-player closed from its window.");
                            SetConfigFromHost("miniPlayer", false);
                        });
                    miniPlayer.PlaceBottomRight();
                }
                if (!miniPlayer.Visible)
                {
                    miniPlayer.Show();
                    HostLog.Write("Mini-player opened.");
                }
                miniPlayer.UpdateSnapshot(snapshot);
                string url = snapshot.ArtworkUrl ?? "";
                if (!string.Equals(miniPlayer.ArtworkUrl, url, StringComparison.Ordinal))
                {
                    Bitmap cached = TakeCachedArtwork(url);
                    miniPlayer.SetArtworkUrl(url, cached);
                    if (!string.IsNullOrEmpty(url) && cached == null) RequestArtwork(url);
                }
            }
            else if (miniPlayer != null && miniPlayer.Visible)
            {
                miniPlayer.Hide();
                HostLog.Write("Mini-player hidden.");
            }
        }

        private void ShowTrackToast(HostSnapshot snapshot)
        {
            if (exiting || updating || string.IsNullOrEmpty(snapshot.Title)) return;
            EnsureArtworkLoader();
            if (toast == null || toast.IsDisposed)
            {
                toast = new TrackToast(delegate { ShowMainWindow(null); });
            }
            string url = snapshot.ArtworkUrl ?? "";
            Bitmap cached = TakeCachedArtwork(url);
            int lift = (miniPlayer != null && miniPlayer.Visible) ? miniPlayer.Height : 0;
            if (toast.Visible) toast.Hide();
            toast.Present(snapshot.Title, snapshot.Artist, url, cached, lift, snapshot.Accent);
            HostLog.Write("Track notification: " + snapshot.Title + " - " + snapshot.Artist);
            if (!string.IsNullOrEmpty(url) && cached == null) RequestArtwork(url);
        }

        private void EnsureArtworkLoader()
        {
            if (artworkLoader != null) return;
            // Small hidden control used to marshal artwork downloads back to the UI thread.
            dispatcher = new Control();
            try { IntPtr unused = dispatcher.Handle; } catch { }
            artworkLoader = new ArtworkLoader(dispatcher);
        }

        /// <summary>Returns an owned copy of cached artwork, or null. The caller disposes it.</summary>
        private Bitmap TakeCachedArtwork(string url)
        {
            return artworkLoader == null ? null : artworkLoader.TakeCachedCopy(url);
        }

        private void RequestArtwork(string url)
        {
            EnsureArtworkLoader();
            artworkLoader.Request(url, delegate(Bitmap bitmap)
            {
                if (exiting)
                {
                    if (bitmap != null) { try { bitmap.Dispose(); } catch { } }
                    return;
                }
                if (miniPlayer != null && miniPlayer.Visible && miniPlayer.ArtworkUrl == url && bitmap != null)
                {
                    // The widget takes ownership when it still wants this URL.
                    if (miniPlayer.SetArtwork(url, bitmap)) bitmap = null;
                }
                if (toast != null && toast.Visible && toast.ArtworkUrl == url)
                {
                    Bitmap forToast = bitmap ?? TakeCachedArtwork(url);
                    if (forToast != null)
                    {
                        if (toast.SetArtwork(url, forToast)) bitmap = null;
                        else if (!ReferenceEquals(forToast, bitmap)) forToast.Dispose();
                    }
                }
                if (bitmap != null) { try { bitmap.Dispose(); } catch { } }
            });
        }

        /// <summary>Persist a dashboard setting from the tray or the mini-player.</summary>
        private void SetConfigFromHost(string key, bool value)
        {
            if (exiting || updating) return;
            if (!EnsureBackendRunning())
            {
                ShowBalloon("Lilt isn't running", "Open Lilt to restart it.", ToolTipIcon.Warning);
                return;
            }
            HttpResult result = Http.PostJson(
                dashboardUrl + "/api/config",
                "{\"" + key + "\":" + (value ? "true" : "false") + "}",
                3000);
            if (!result.Ok)
            {
                HostLog.Write("Could not change " + key + ": " + result.Error);
                ShowBalloon("Lilt", "Couldn't change that setting: " + (result.Error ?? "unknown error"), ToolTipIcon.Warning);
                PollHost();
                return;
            }
            PollHost();
        }

        private void ApplyShortcuts(HostSnapshot snapshot)
        {
            string signature = snapshot.ShortcutKey();
            if (signature == shortcutsSignature) return;
            shortcutsSignature = signature;
            Dictionary<string, string> map = new Dictionary<string, string>();
            map["playPause"] = snapshot.ShortcutPlayPause;
            map["next"] = snapshot.ShortcutNext;
            map["previous"] = snapshot.ShortcutPrevious;
            map["toggleWindow"] = snapshot.ShortcutToggleWindow;
            map["togglePresence"] = snapshot.ShortcutTogglePresence;
            int registered = 0;
            foreach (string value in map.Values)
            {
                if (!string.IsNullOrEmpty(value)) registered++;
            }
            if (registered == 0)
            {
                if (hotkeys != null)
                {
                    hotkeys.Dispose();
                    hotkeys = null;
                }
                lastShortcutFailure = "";
                HostLog.Write("Global shortcuts registered: 0.");
                return;
            }
            if (hotkeys == null) hotkeys = new HotkeyManager();
            string failed = hotkeys.Configure(map, OnHotkey);
            int failedCount = string.IsNullOrEmpty(failed) ? 0 : failed.Split(',').Length;
            int succeeded = Math.Max(0, registered - failedCount);
            HostLog.Write("Global shortcuts registered: " + succeeded.ToString(CultureInfo.InvariantCulture)
                + (string.IsNullOrEmpty(failed) ? "." : "; unavailable: " + failed + "."));
            if (failed != lastShortcutFailure)
            {
                lastShortcutFailure = failed;
                if (!string.IsNullOrEmpty(failed))
                {
                    HostLog.Write("Global shortcut already in use by another app: " + failed);
                    ShowBalloon(
                        "Shortcut unavailable",
                        failed + " is already used by another app. Pick another key in Settings.",
                        ToolTipIcon.Warning);
                }
            }
        }

        private void OnHotkey(string action)
        {
            if (exiting || updating) return;
            if (action == "playPause")
            {
                SendPlayback("playPause");
            }
            else if (action == "next")
            {
                SendPlayback("next");
            }
            else if (action == "previous")
            {
                SendPlayback("previous");
            }
            else if (action == "toggleWindow")
            {
                ToggleMainWindow();
            }
            else if (action == "togglePresence")
            {
                TogglePresence();
            }
        }

        private void ToggleMainWindow()
        {
            if (exiting || updating) return;
            if (window != null && !window.IsDisposed && window.Visible)
            {
                try { window.Close(); } catch { }
                return;
            }
            ShowMainWindow(null);
        }

        private static string Truncate(string value, int maxLength)
        {
            if (string.IsNullOrEmpty(value) || value.Length <= maxLength) return value ?? "";
            return value.Substring(0, maxLength - 1) + "\u2026";
        }

        private void StartUpdate()
        {
            if (updating || exiting) return;
            HttpResult planResult = Http.Get(dashboardUrl + "/api/update/plan", 2000);
            string file = planResult.Ok ? MiniJson.GetString(planResult.Body, "file") : null;
            string version = planResult.Ok ? MiniJson.GetString(planResult.Body, "version") : null;
            if (string.IsNullOrEmpty(file) || !File.Exists(file))
            {
                CancelUpdate("The downloaded update could not be found. Please download it again.");
                return;
            }
            string target = Application.ExecutablePath;
            string arguments = "--apply-update " + Process.GetCurrentProcess().Id.ToString(CultureInfo.InvariantCulture)
                + " --update-target \"" + target + "\"";
            try
            {
                ProcessStartInfo info = new ProcessStartInfo(file);
                info.Arguments = arguments;
                info.UseShellExecute = false;
                info.CreateNoWindow = true;
                info.WorkingDirectory = this.updateDir;
                Process updater = Process.Start(info);
                if (updater == null) throw new InvalidOperationException("The update process did not start.");
            }
            catch (Exception ex)
            {
                CancelUpdate("Lilt could not start the update: " + ex.Message);
                return;
            }
            updating = true;
            HostLog.Write("Starting update to " + (version ?? "the new version") + " and restarting.");
            ExitApplication();
        }

        private void CancelUpdate(string message)
        {
            updating = false;
            string escaped = message.Replace("\\", "\\\\").Replace("\"", "\\\"").Replace("\r", " ").Replace("\n", " ");
            Http.PostJson(dashboardUrl + "/api/update/cancel-install", "{\"error\":\"" + escaped + "\"}", 2000);
            HostLog.Write("Update could not start: " + message);
            ShowBalloon("Update failed", message, ToolTipIcon.Warning);
        }

        private void ShowSettingsWindow()
        {
            ShowMainWindow("#settings");
        }

        private void SendPlayback(string action)
        {
            if (exiting) return;
            if (!EnsureBackendRunning())
            {
                ShowBalloon("Lilt isn't running", "Open Lilt to restart it.", ToolTipIcon.Warning);
                return;
            }
            HttpResult result = Http.PostJson(dashboardUrl + "/api/playback/control", "{\"action\":\"" + action + "\"}", 3500);
            if (!result.Ok)
            {
                ShowBalloon("Lilt", result.Error ?? "Couldn't control Spotify.", ToolTipIcon.Warning);
                return;
            }
            HostLog.Write("Playback command sent: " + action + ".");
            PollHost();
        }

        private void TogglePresence()
        {
            if (exiting) return;
            if (!EnsureBackendRunning())
            {
                ShowBalloon("Lilt isn't running", "Open Lilt to restart it.", ToolTipIcon.Warning);
                return;
            }
            bool target = !isPaused;
            HttpResult result = Http.PostJson(
                dashboardUrl + "/api/presence/pause",
                "{\"paused\":" + (target ? "true" : "false") + "}",
                3000);
            if (!result.Ok)
            {
                HostLog.Write("Pause toggle failed: " + result.Error);
                ShowBalloon("Lilt", "Couldn't change Discord presence: " + result.Error, ToolTipIcon.Warning);
                return;
            }
            isPaused = target;
            UpdatePauseText();
            HostLog.Write(target ? "Discord presence paused." : "Discord presence resumed.");
            ShowBalloon("Lilt", target ? "Discord presence paused." : "Discord presence resumed.", ToolTipIcon.Info);
        }

        private void UpdatePauseText()
        {
            try { pauseItem.Text = isPaused ? "Resume Discord presence" : "Pause Discord presence"; } catch { }
        }

        private void ReconnectDiscord()
        {
            if (exiting) return;
            if (!EnsureBackendRunning())
            {
                ShowBalloon("Lilt isn't running", "Open Lilt to restart it.", ToolTipIcon.Warning);
                return;
            }
            HttpResult result = Http.PostJson(dashboardUrl + "/api/discord/reconnect", "{}", 3500);
            if (result.Ok)
            {
                HostLog.Write("Reconnect Discord requested.");
                ShowBalloon("Lilt", "Reconnecting to Discord...", ToolTipIcon.Info);
            }
            else
            {
                HostLog.Write("Reconnect failed: " + result.Error);
                ShowBalloon("Lilt", "Couldn't reconnect to Discord: " + result.Error, ToolTipIcon.Warning);
            }
        }

        private void OpenInBrowser()
        {
            try
            {
                ShellOpen.Url(dashboardUrl + "/");
            }
            catch (Exception ex)
            {
                HostLog.Write("Could not open browser: " + ex.Message);
                ShowBalloon("Lilt", "Couldn't open the dashboard in your browser: " + ex.Message, ToolTipIcon.Warning);
            }
        }

        private void ToggleStartup()
        {
            bool target = !startupItem.Checked;
            if (StartupRegistry.SetEnabled(target))
            {
                startupItem.Checked = target;
                HostLog.Write(target ? "Start with Windows enabled." : "Start with Windows disabled.");
                ShowBalloon("Lilt", target ? "Lilt will start with Windows, hidden in the tray." : "Lilt won't start with Windows any more.", ToolTipIcon.Info);
            }
            else
            {
                HostLog.Write("Could not update the Windows startup entry.");
                ShowBalloon("Lilt", "Couldn't update the Windows startup setting for this user.", ToolTipIcon.Warning);
            }
        }

        private void ShowBalloon(string title, string text, ToolTipIcon icon)
        {
            try { tray.ShowBalloonTip(3000, title, text, icon); } catch { }
        }

        private void ExitApplication()
        {
            if (exiting) return;
            exiting = true;
            HostLog.Write("Quit requested; stopping.");
            try { SystemEvents.SessionEnding -= OnSessionEnding; } catch { }
            try { if (timer != null) { timer.Stop(); timer.Dispose(); } } catch { }
            try { if (startupTimer != null) { startupTimer.Stop(); startupTimer.Dispose(); } } catch { }
            try { if (disposeWindowTimer != null) { disposeWindowTimer.Stop(); disposeWindowTimer.Dispose(); } } catch { }
            try { if (hotkeys != null) hotkeys.Dispose(); } catch { }
            if (toast != null)
            {
                try { toast.AllowRealClose(); toast.Close(); toast.Dispose(); } catch { }
                toast = null;
            }
            if (miniPlayer != null)
            {
                try { miniPlayer.AllowRealClose(); miniPlayer.Close(); miniPlayer.Dispose(); } catch { }
                miniPlayer = null;
            }
            try { if (artworkLoader != null) artworkLoader.Dispose(); } catch { }
            try { if (dispatcher != null) dispatcher.Dispose(); } catch { }
            if (window != null)
            {
                try
                {
                    window.AllowClose = true;
                    window.Close();
                }
                catch { }
                try { window.Dispose(); } catch { }
                window = null;
            }
            try { tray.Visible = false; tray.Dispose(); } catch { }
            if (backend != null)
            {
                try { backend.Stop(); } catch (Exception ex) { HostLog.Write("Stopping background service failed: " + ex.Message); }
                backendRunning = false;
                try { backend.Dispose(); } catch { }
                backend = null;
            }
            HostLog.Write("Lilt stopped.");
            ExitThread();
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing)
            {
                if (!exiting) ExitApplication();
                try { menu.Dispose(); } catch { }
            }
            base.Dispose(disposing);
        }
    }
}
