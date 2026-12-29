using System;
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
        private readonly string dashboardUrl;
        private readonly int port;
        private readonly Icon appIcon;
        private readonly NotifyIcon tray;
        private readonly ContextMenuStrip menu;
        private readonly ToolStripMenuItem openItem;
        private readonly ToolStripMenuItem pauseItem;
        private readonly ToolStripMenuItem reconnectItem;
        private readonly ToolStripMenuItem browserItem;
        private readonly ToolStripMenuItem startupItem;
        private readonly ToolStripMenuItem quitItem;
        private readonly System.Windows.Forms.Timer timer;
        private readonly System.Windows.Forms.Timer startupTimer;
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
            string suffix = Environment.GetEnvironmentVariable("LILT_INSTANCE_SUFFIX");
            if (!string.IsNullOrEmpty(suffix))
            {
                StringBuilder safe = new StringBuilder();
                for (int i = 0; i < suffix.Length && safe.Length < 32; i++)
                {
                    char c = suffix[i];
                    if (char.IsLetterOrDigit(c) || c == '-' || c == '_') safe.Append(c);
                }
                if (safe.Length > 0) webViewDirName = "WebView2-" + safe.ToString();
            }
            this.webViewDataDir = Path.Combine(localBase, webViewDirName);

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
            this.openItem.Click += delegate { ShowMainWindow(); };
            this.menu.Items.Add(this.openItem);
            this.menu.Items.Add(new ToolStripSeparator());

            this.pauseItem = new ToolStripMenuItem("Pause Discord presence");
            this.pauseItem.Click += delegate { TogglePresence(); };
            this.menu.Items.Add(this.pauseItem);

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

            this.menu.Items.Add(new ToolStripSeparator());
            this.quitItem = new ToolStripMenuItem("Quit Lilt");
            this.quitItem.Click += delegate { ExitApplication(); };
            this.menu.Items.Add(this.quitItem);

            this.tray = new NotifyIcon();
            this.tray.Icon = this.appIcon;
            this.tray.Text = "Lilt - lyrics on your Discord status";
            this.tray.ContextMenuStrip = this.menu;
            this.tray.Visible = true;
            this.tray.DoubleClick += delegate { ShowMainWindow(); };

            try { SystemEvents.SessionEnding += OnSessionEnding; } catch { }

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
                ShowMainWindow();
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
                backend = new BackendService(backendExe, port);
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
            if (ok && window != null && !window.IsDisposed) window.LoadDashboard();
            return ok;
        }

        private void ShowMainWindow()
        {
            if (exiting) return;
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
            string runtimeError;
            if (!WebView2Bootstrap.RuntimeAvailable(out runtimeError))
            {
                EnableBrowserFallback("The Microsoft Edge WebView2 Runtime is not installed. " + runtimeError);
                return;
            }
            if (window == null || window.IsDisposed)
            {
                try
                {
                    window = new BrowserWindow(
                        dashboardUrl,
                        webViewDataDir,
                        appIcon,
                        delegate(string message) { OnBrowserInitFailed(message); },
                        delegate { OnWindowHidden(); },
                        delegate { OnWindowsShutdown(); });
                }
                catch (Exception ex)
                {
                    HostLog.Write("Could not create window: " + ex.Message);
                    EnableBrowserFallback("Lilt could not create its window: " + ex.Message);
                    return;
                }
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
            if (!closeHintShown)
            {
                closeHintShown = true;
                ShowBalloon("Lilt is still running", "Lilt keeps your lyric on Discord in the background. Use the tray icon to reopen it or quit.", ToolTipIcon.Info);
            }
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
            if (backend != null && backend.ExitedUnexpectedly)
            {
                backend.ConsumeUnexpectedExit();
                backendRunning = false;
                isPaused = false;
                UpdatePauseText();
                HostLog.Write("Background service exited unexpectedly (code " + backend.LastExitCode.ToString(CultureInfo.InvariantCulture) + ").");
                ShowBalloon("Lilt stopped", "The background service stopped unexpectedly. Open Lilt to restart it.", ToolTipIcon.Warning);
            }
            if (show)
            {
                ShowMainWindow();
            }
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
                ProcessStartInfo info = new ProcessStartInfo(dashboardUrl + "/");
                info.UseShellExecute = true;
                Process.Start(info);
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
