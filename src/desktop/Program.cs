using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Runtime.CompilerServices;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;

namespace LiltDesktop
{
    internal static class HostInfo
    {
        // Replaced with the real version by scripts/package.mjs.
        public const string Version = "__APP_VERSION__";
        public const string WindowTitle = "Lilt";
    }

    internal static class Program
    {
        private const string MutexName = "Local\\LiltDesktopApp";
        private const string ShowEventName = "Local\\LiltDesktopShow";
        private const string QuitEventName = "Local\\LiltDesktopQuit";

        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Auto)]
        private struct PROCESSENTRY32
        {
            public uint dwSize;
            public uint cntUsage;
            public uint th32ProcessID;
            public IntPtr th32DefaultHeapID;
            public uint th32ModuleID;
            public uint cntThreads;
            public uint th32ParentProcessID;
            public int pcPriClassBase;
            public uint dwFlags;
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)]
            public string szExeFile;
        }

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern IntPtr CreateToolhelp32Snapshot(uint dwFlags, uint th32ProcessID);

        [DllImport("kernel32.dll", CharSet = CharSet.Auto, SetLastError = true)]
        private static extern bool Process32First(IntPtr hSnapshot, ref PROCESSENTRY32 lppe);

        [DllImport("kernel32.dll", CharSet = CharSet.Auto, SetLastError = true)]
        private static extern bool Process32Next(IntPtr hSnapshot, ref PROCESSENTRY32 lppe);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool CloseHandle(IntPtr hObject);

        /// <summary>
        /// If Lilt.exe was launched by a web browser (for example running a
        /// freshly downloaded copy from the Downloads bubble), ignore any
        /// LILT_* / WEBVIEW2_* variables that browser may have inherited from a
        /// development/test parent. That stops a browser-launched copy from
        /// opening a temporary test data folder or port instead of the user's
        /// real data. Normal launches from Explorer, PowerShell or the tray are
        /// untouched, as are environment variables set on purpose there.
        /// </summary>
        private static void SanitizeBrowserInheritedEnvironment()
        {
            try
            {
                uint self = (uint)Process.GetCurrentProcess().Id;
                IntPtr snapshot = CreateToolhelp32Snapshot(0x00000002, 0);
                if (snapshot == IntPtr.Zero || snapshot == new IntPtr(-1)) return;
                uint parentPid = 0;
                string parentName = null;
                try
                {
                    PROCESSENTRY32 entry = new PROCESSENTRY32();
                    entry.dwSize = (uint)Marshal.SizeOf(typeof(PROCESSENTRY32));
                    if (Process32First(snapshot, ref entry))
                    {
                        do
                        {
                            if (entry.th32ProcessID == self)
                            {
                                parentPid = entry.th32ParentProcessID;
                                break;
                            }
                        } while (Process32Next(snapshot, ref entry));
                    }
                    if (parentPid != 0)
                    {
                        PROCESSENTRY32 parent = new PROCESSENTRY32();
                        parent.dwSize = (uint)Marshal.SizeOf(typeof(PROCESSENTRY32));
                        if (Process32First(snapshot, ref parent))
                        {
                            do
                            {
                                if (parent.th32ProcessID == parentPid)
                                {
                                    parentName = parent.szExeFile;
                                    break;
                                }
                            } while (Process32Next(snapshot, ref parent));
                        }
                    }
                }
                finally
                {
                    CloseHandle(snapshot);
                }
                if (string.IsNullOrEmpty(parentName)) return;
                string lower = parentName.ToLowerInvariant();
                bool browser = lower == "brave.exe" || lower == "chrome.exe" || lower == "msedge.exe"
                    || lower == "firefox.exe" || lower == "opera.exe" || lower == "vivaldi.exe"
                    || lower == "arc.exe" || lower == "chromium.exe" || lower == "waterfox.exe"
                    || lower == "librewolf.exe" || lower == "floorp.exe" || lower == "zen.exe"
                    || lower == "tor.exe";
                if (!browser) return;
                string[] names = new string[]
                {
                    "LILT_DATA_DIR", "LILT_BACKUP_DIR", "LILT_PORT", "LILT_INSTANCE_SUFFIX",
                    "LILT_UPDATE_DIR", "LILT_UPDATE_API_URL", "LILT_UPDATE_CHECK", "LILT_MEDIA_HELPER",
                    "LILT_NO_OPEN", "LILT_HOSTED", "LILT_DESKTOP_HOST", "LILT_EXE_PATH",
                    "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS"
                };
                for (int i = 0; i < names.Length; i++)
                {
                    Environment.SetEnvironmentVariable(names[i], null);
                }
            }
            catch
            {
                // Parent detection is best effort; startup continues normally.
            }
        }

        /// <summary>
        /// Optional suffix for development/testing (LILT_INSTANCE_SUFFIX) so a
        /// test build can run beside an already-running Lilt. Empty normally.
        /// </summary>
        private static string InstanceSuffix()
        {
            string raw = Environment.GetEnvironmentVariable("LILT_INSTANCE_SUFFIX");
            if (string.IsNullOrEmpty(raw)) return "";
            StringBuilder builder = new StringBuilder();
            for (int i = 0; i < raw.Length && builder.Length < 32; i++)
            {
                char c = raw[i];
                if (char.IsLetterOrDigit(c) || c == '-' || c == '_') builder.Append(c);
            }
            return builder.Length == 0 ? "" : "-" + builder.ToString();
        }

        [STAThread]
        private static int Main(string[] args)
        {
            // Do this before reading any more environment configuration.
            SanitizeBrowserInheritedEnvironment();
            string suffix = InstanceSuffix();
            string mutexName = MutexName + suffix;
            string showName = ShowEventName + suffix;
            string quitName = QuitEventName + suffix;

            if (HasFlag(args, "--startup"))
            {
                // Used by the Settings tab to change the same per-user Run entry
                // as the tray menu, without starting a second copy of Lilt.
                string mode = ArgValue(args, "--startup");
                bool enable = string.Equals(mode, "on", StringComparison.OrdinalIgnoreCase);
                return StartupRegistry.SetEnabled(enable) ? 0 : 1;
            }

            if (HasFlag(args, "--apply-update"))
            {
                // A freshly downloaded Lilt.exe swaps itself in and restarts Lilt.
                string oldPidText = ArgValue(args, "--apply-update");
                string updateTarget = ArgValue(args, "--update-target");
                if (string.IsNullOrEmpty(oldPidText) || string.IsNullOrEmpty(updateTarget)) return 1;
                return SelfUpdater.ApplyUpdate(oldPidText, updateTarget);
            }

            if (HasFlag(args, "--quit"))
            {
                // Ask a running Lilt window to quit cleanly (used by scripts and tests).
                try
                {
                    using (EventWaitHandle quitEvent = EventWaitHandle.OpenExisting(quitName))
                    {
                        quitEvent.Set();
                    }
                }
                catch (WaitHandleCannotBeOpenedException) { }
                return 0;
            }

            bool createdNew;
            Mutex mutex = new Mutex(true, mutexName, out createdNew);
            if (!createdNew)
            {
                mutex.Dispose();
                // A second launch just brings the running window to the front.
                try
                {
                    using (EventWaitHandle showEvent = EventWaitHandle.OpenExisting(showName))
                    {
                        showEvent.Set();
                    }
                }
                catch (WaitHandleCannotBeOpenedException) { }
                return 0;
            }

            EventWaitHandle show = null;
            EventWaitHandle quit = null;
            try
            {
                HostLog.Init(HostPaths.DataDir());
                show = new EventWaitHandle(false, EventResetMode.AutoReset, showName);
                quit = new EventWaitHandle(false, EventResetMode.AutoReset, quitName);

                string localBase = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Lilt");
                string appDir = Path.Combine(localBase, "app", HostInfo.Version);
                EmbeddedAssemblies.ExtractAll(appDir);
                EmbeddedAssemblies.CleanupOldVersions(Path.Combine(localBase, "app"), HostInfo.Version);
                AppDomain.CurrentDomain.AssemblyResolve += EmbeddedAssemblies.Resolve;
                return LiltShell.Run(args, appDir, localBase, show, quit);
            }
            catch (Exception ex)
            {
                HostLog.Write("Fatal startup error: " + ex);
                try
                {
                    MessageBox.Show("Lilt could not start:\n\n" + ex.Message, HostInfo.WindowTitle, MessageBoxButtons.OK, MessageBoxIcon.Error);
                }
                catch { }
                return 1;
            }
            finally
            {
                if (show != null) show.Dispose();
                if (quit != null) quit.Dispose();
                try { mutex.ReleaseMutex(); } catch { }
                mutex.Dispose();
            }
        }

        private static bool HasFlag(string[] args, string flag)
        {
            for (int i = 0; i < args.Length; i++)
            {
                if (string.Equals(args[i], flag, StringComparison.OrdinalIgnoreCase)) return true;
            }
            return false;
        }

        private static string ArgValue(string[] args, string flag)
        {
            for (int i = 0; i < args.Length; i++)
            {
                if (string.Equals(args[i], flag, StringComparison.OrdinalIgnoreCase))
                {
                    return i + 1 < args.Length ? args[i + 1] : "";
                }
            }
            return "";
        }
    }

    internal static class LiltShell
    {
        public static int Run(string[] args, string appDir, string localBase, EventWaitHandle showEvent, EventWaitHandle quitEvent)
        {
            WebView2Bootstrap.SetLoaderFolder(appDir);
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.SetUnhandledExceptionMode(UnhandledExceptionMode.CatchException);
            Application.ThreadException += delegate(object sender, ThreadExceptionEventArgs e)
            {
                HostLog.Write("Unhandled UI error: " + e.Exception);
                try
                {
                    MessageBox.Show("Lilt hit an unexpected problem:\n\n" + e.Exception.Message, HostInfo.WindowTitle, MessageBoxButtons.OK, MessageBoxIcon.Error);
                }
                catch { }
            };
            using (LiltApplication app = new LiltApplication(args, appDir, localBase, showEvent, quitEvent))
            {
                Application.Run(app);
            }
            return 0;
        }
    }

    internal static class EmbeddedAssemblies
    {
        private static string supportDir;

        public static void ExtractAll(string dir)
        {
            Directory.CreateDirectory(dir);
            supportDir = dir;
            Extract("lilt.backend.exe", Path.Combine(dir, "LiltBackend.exe"));
            Extract("lilt.media.exe", Path.Combine(dir, "LiltMedia.exe"));
            Extract("lilt.webview2.core.dll", Path.Combine(dir, "Microsoft.Web.WebView2.Core.dll"));
            Extract("lilt.webview2.winforms.dll", Path.Combine(dir, "Microsoft.Web.WebView2.WinForms.dll"));
            Extract("lilt.webview2.loader.dll", Path.Combine(dir, "WebView2Loader.dll"));
        }

        public static void CleanupOldVersions(string appRoot, string keepVersion)
        {
            try
            {
                if (!Directory.Exists(appRoot)) return;
                string[] dirs = Directory.GetDirectories(appRoot);
                for (int i = 0; i < dirs.Length; i++)
                {
                    string name = Path.GetFileName(dirs[i]);
                    if (!string.Equals(name, keepVersion, StringComparison.OrdinalIgnoreCase))
                    {
                        try { Directory.Delete(dirs[i], true); } catch { }
                    }
                }
            }
            catch { }
        }

        private static void Extract(string resourceName, string destPath)
        {
            using (Stream input = Assembly.GetExecutingAssembly().GetManifestResourceStream(resourceName))
            {
                if (input == null) throw new InvalidOperationException("Missing embedded file: " + resourceName);
                FileInfo existing = new FileInfo(destPath);
                bool upToDate = existing.Exists && existing.Length == input.Length;
                if (upToDate)
                {
                    // A rebuilt host with the same version (development/test builds)
                    // must refresh its extracted files too, even if the new file
                    // happens to have exactly the same length.
                    try { upToDate = existing.LastWriteTimeUtc >= File.GetLastWriteTimeUtc(Application.ExecutablePath); }
                    catch { upToDate = false; }
                }
                if (upToDate) return;
                string temp = destPath + ".tmp-" + Process.GetCurrentProcess().Id.ToString();
                using (FileStream output = new FileStream(temp, FileMode.Create, FileAccess.Write, FileShare.None))
                {
                    input.CopyTo(output);
                }
                try
                {
                    if (File.Exists(destPath)) File.Delete(destPath);
                    File.Move(temp, destPath);
                }
                catch
                {
                    try { if (File.Exists(temp)) File.Delete(temp); } catch { }
                    if (!File.Exists(destPath)) throw;
                }
            }
        }

        public static Assembly Resolve(object sender, ResolveEventArgs args)
        {
            try
            {
                string simple = new AssemblyName(args.Name).Name;
                string file = null;
                if (string.Equals(simple, "Microsoft.Web.WebView2.Core", StringComparison.OrdinalIgnoreCase))
                {
                    file = Path.Combine(supportDir, "Microsoft.Web.WebView2.Core.dll");
                }
                else if (string.Equals(simple, "Microsoft.Web.WebView2.WinForms", StringComparison.OrdinalIgnoreCase))
                {
                    file = Path.Combine(supportDir, "Microsoft.Web.WebView2.WinForms.dll");
                }
                if (file != null && File.Exists(file)) return Assembly.LoadFrom(file);
            }
            catch { }
            return null;
        }
    }
}
