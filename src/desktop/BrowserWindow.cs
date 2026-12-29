using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Runtime.CompilerServices;
using System.Runtime.InteropServices;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace LiltDesktop
{
    internal static class WebView2Bootstrap
    {
        [MethodImpl(MethodImplOptions.NoInlining)]
        public static void SetLoaderFolder(string folder)
        {
            try
            {
                CoreWebView2Environment.SetLoaderDllFolderPath(folder);
            }
            catch { }
        }

        [MethodImpl(MethodImplOptions.NoInlining)]
        public static bool RuntimeAvailable(out string error)
        {
            error = null;
            try
            {
                string version = CoreWebView2Environment.GetAvailableBrowserVersionString();
                return !string.IsNullOrEmpty(version);
            }
            catch (Exception ex)
            {
                error = ex.Message;
                return false;
            }
        }
    }

    /// <summary>
    /// The Lilt desktop window. It shows the dashboard served by the background
    /// service inside WebView2, uses the app icon/taskbar identity, opens any
    /// external link in the default browser, and hides to the tray on close
    /// unless the application is really quitting.
    /// </summary>
    internal sealed class BrowserWindow : Form
    {
        [DllImport("dwmapi.dll")]
        private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attribute, ref int value, int size);

        private readonly string url;
        private readonly string origin;
        private readonly string webViewDataDir;
        private readonly Action<string> initFailed;
        private readonly Action hiddenToTray;
        private readonly Action shutdownRequested;
        private readonly WebView2 webView;
        private bool allowClose;
        private bool loading;

        public BrowserWindow(string url, string webViewDataDir, Icon icon, Action<string> initFailed, Action hiddenToTray, Action shutdownRequested)
        {
            this.url = url;
            this.origin = new Uri(url).GetLeftPart(UriPartial.Authority);
            this.webViewDataDir = webViewDataDir;
            this.initFailed = initFailed;
            this.hiddenToTray = hiddenToTray;
            this.shutdownRequested = shutdownRequested;

            Text = HostInfo.WindowTitle;
            Icon = icon;
            BackColor = Color.FromArgb(8, 10, 17);
            StartPosition = FormStartPosition.CenterScreen;
            MinimumSize = new Size(920, 640);
            AutoScaleMode = AutoScaleMode.Dpi;
            try
            {
                Rectangle area = Screen.PrimaryScreen.WorkingArea;
                int width = Math.Min(1180, Math.Max(920, area.Width - 120));
                int height = Math.Min(860, Math.Max(640, area.Height - 100));
                Size = new Size(width, height);
            }
            catch
            {
                Size = new Size(1180, 860);
            }

            webView = new WebView2();
            webView.Dock = DockStyle.Fill;
            try { webView.DefaultBackgroundColor = Color.FromArgb(8, 10, 17); } catch { }
            Controls.Add(webView);
        }

        public bool AllowClose
        {
            get { return allowClose; }
            set { allowClose = value; }
        }

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            ApplyDarkTitleBar();
        }

        /// <summary>
        /// Ask DWM for a dark title bar (Windows 10 1809+) and, on Windows 11,
        /// tint its caption/border/text to match the dashboard instead of the
        /// default white title bar.
        /// </summary>
        private void ApplyDarkTitleBar()
        {
            try
            {
                int enabled = 1;
                if (DwmSetWindowAttribute(Handle, 20, ref enabled, sizeof(int)) != 0)
                {
                    DwmSetWindowAttribute(Handle, 19, ref enabled, sizeof(int));
                }
                int caption = 0x00180D0A; // COLORREF (0x00BBGGRR) for #0A0D18
                DwmSetWindowAttribute(Handle, 35, ref caption, sizeof(int));
                int text = 0x00EAF2F7; // #F7F2EA
                DwmSetWindowAttribute(Handle, 36, ref text, sizeof(int));
                int border = 0x00201C1A; // #1A1C20
                DwmSetWindowAttribute(Handle, 34, ref border, sizeof(int));
            }
            catch { }
        }

        protected override void OnLoad(EventArgs e)
        {
            base.OnLoad(e);
            if (!loading)
            {
                loading = true;
                InitializeBrowser();
            }
        }

        private async void InitializeBrowser()
        {
            try
            {
                Directory.CreateDirectory(webViewDataDir);
                // Lilt only shows its own trusted local dashboard. Disabling
                // the GPU and running WebView2 in one browser process keeps the
                // visible-window private working set under 120 MB (Edge's
                // default six-process layout measured ~146 MB). SmartScreen and
                // other security features stay enabled. Extra arguments from the
                // environment are kept for diagnostics/CDP.
                string browserArgs = "--single-process --disable-gpu --disable-background-networking --disable-component-update --disable-sync --no-first-run";
                string extraArgs = Environment.GetEnvironmentVariable("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS");
                if (!string.IsNullOrEmpty(extraArgs)) browserArgs = browserArgs + " " + extraArgs;
                CoreWebView2EnvironmentOptions options = new CoreWebView2EnvironmentOptions(browserArgs);
                CoreWebView2Environment environment = await CoreWebView2Environment.CreateAsync(null, webViewDataDir, options);
                await webView.EnsureCoreWebView2Async(environment);
                if (IsDisposed) return;
                CoreWebView2 core = webView.CoreWebView2;
                core.Settings.AreDevToolsEnabled = false;
                core.Settings.IsStatusBarEnabled = false;
                core.Settings.IsZoomControlEnabled = true;
                try { webView.DefaultBackgroundColor = Color.FromArgb(8, 10, 17); } catch { }
                core.NewWindowRequested += OnNewWindowRequested;
                core.NavigationStarting += OnNavigationStarting;
                core.DocumentTitleChanged += OnDocumentTitleChanged;
                core.Navigate(url);
            }
            catch (Exception ex)
            {
                if (!IsDisposed && initFailed != null) initFailed(ex.Message);
            }
        }

        private void OnNewWindowRequested(object sender, CoreWebView2NewWindowRequestedEventArgs e)
        {
            e.Handled = true;
            OpenExternal(e.Uri);
        }

        private void OnNavigationStarting(object sender, CoreWebView2NavigationStartingEventArgs e)
        {
            if (string.IsNullOrEmpty(e.Uri)) return;
            if (!e.Uri.StartsWith(origin, StringComparison.OrdinalIgnoreCase))
            {
                e.Cancel = true;
                OpenExternal(e.Uri);
            }
        }

        private void OnDocumentTitleChanged(object sender, object e)
        {
            try { Text = HostInfo.WindowTitle; } catch { }
        }

        private static void OpenExternal(string target)
        {
            try
            {
                Uri uri;
                if (!Uri.TryCreate(target, UriKind.Absolute, out uri)) return;
                if (uri.Scheme != Uri.UriSchemeHttp && uri.Scheme != Uri.UriSchemeHttps) return;
                ShellOpen.Url(uri.AbsoluteUri);
            }
            catch (Exception ex)
            {
                HostLog.Write("Could not open link " + target + ": " + ex.Message);
            }
        }

        /// <summary>Reload the dashboard (for example after the background service was restarted).</summary>
        public void LoadDashboard()
        {
            try
            {
                if (webView != null && webView.CoreWebView2 != null)
                {
                    webView.CoreWebView2.Navigate(url);
                }
            }
            catch { }
        }

        /// <summary>Load a dashboard URL (for example a deep link to Settings).</summary>
        public void NavigateTo(string target)
        {
            try
            {
                if (webView != null && webView.CoreWebView2 != null) webView.CoreWebView2.Navigate(target);
            }
            catch { }
        }

        public void Present()
        {
            if (!Visible) Show();
            if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
            Activate();
            BringToFront();
        }

        protected override void OnResize(EventArgs e)
        {
            base.OnResize(e);
            if (!allowClose && WindowState == FormWindowState.Minimized)
            {
                // Minimizing sends Lilt to the tray like closing does; the host
                // then tears WebView2 down so it stops using memory while hidden.
                Hide();
                if (hiddenToTray != null) hiddenToTray();
            }
        }

        protected override void OnFormClosing(FormClosingEventArgs e)
        {
            if (!allowClose && e.CloseReason != CloseReason.WindowsShutDown && e.CloseReason != CloseReason.ApplicationExitCall)
            {
                // X, Alt+F4 and even a programmatic close all hide to the tray
                // instead of leaving Lilt without a window. Only an explicit
                // quit or Windows shutdown lets the form actually close.
                e.Cancel = true;
                Hide();
                if (hiddenToTray != null) hiddenToTray();
                return;
            }
            // Only a real Windows shutdown/logoff should stop Lilt. Closing the
            // window normally (X, Alt+F4) is handled above by hiding to the tray.
            if (e.CloseReason == CloseReason.WindowsShutDown)
            {
                allowClose = true;
                if (shutdownRequested != null) shutdownRequested();
            }
            base.OnFormClosing(e);
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing)
            {
                try { webView.Dispose(); } catch { }
            }
            base.Dispose(disposing);
        }
    }
}
