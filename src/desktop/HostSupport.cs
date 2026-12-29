using System;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using Microsoft.Win32;
using System.Windows.Forms;

namespace LiltDesktop
{
    internal static class HostPaths
    {
        /// <summary>The same user data folder the background service uses (config, stats, logs).</summary>
        public static string DataDir()
        {
            string env = Environment.GetEnvironmentVariable("LILT_DATA_DIR");
            if (!string.IsNullOrEmpty(env))
            {
                try { return Path.GetFullPath(env); } catch { }
            }
            return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "Lilt");
        }
    }

    /// <summary>A tiny rotated log for the desktop window itself (host.log in the data folder).</summary>
    internal static class HostLog
    {
        private const long MaxBytes = 256 * 1024;
        private static readonly object Sync = new object();
        private static string filePath;

        public static string FilePath { get { return filePath; } }

        public static void Init(string dataDir)
        {
            try
            {
                Directory.CreateDirectory(dataDir);
                filePath = Path.Combine(dataDir, "host.log");
            }
            catch
            {
                filePath = null;
            }
        }

        public static void Write(string message)
        {
            string target = filePath;
            if (target == null) return;
            lock (Sync)
            {
                try
                {
                    if (File.Exists(target) && new FileInfo(target).Length > MaxBytes)
                    {
                        try { if (File.Exists(target + ".old")) File.Delete(target + ".old"); } catch { }
                        try { File.Move(target, target + ".old"); } catch { }
                    }
                    string line = DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss", CultureInfo.InvariantCulture) + " " + message + Environment.NewLine;
                    using (FileStream stream = new FileStream(target, FileMode.Append, FileAccess.Write, FileShare.ReadWrite | FileShare.Delete))
                    {
                        byte[] bytes = Encoding.UTF8.GetBytes(line);
                        stream.Write(bytes, 0, bytes.Length);
                    }
                }
                catch { }
            }
        }
    }

    internal sealed class HttpResult
    {
        public bool Ok;
        public string Body;
        public string Error;
    }

    /// <summary>Small localhost HTTP client for the tray menu. No proxy, short timeouts.</summary>
    internal static class Http
    {
        public static HttpResult Get(string url, int timeoutMs)
        {
            return Request("GET", url, null, timeoutMs);
        }

        public static HttpResult PostJson(string url, string json, int timeoutMs)
        {
            return Request("POST", url, json, timeoutMs);
        }

        private static HttpResult Request(string method, string url, string json, int timeoutMs)
        {
            HttpResult result = new HttpResult();
            try
            {
                HttpWebRequest request = (HttpWebRequest)WebRequest.Create(url);
                request.Method = method;
                request.Proxy = null;
                request.KeepAlive = false;
                request.Timeout = timeoutMs;
                request.ReadWriteTimeout = timeoutMs;
                request.AllowAutoRedirect = false;
                request.ServicePoint.Expect100Continue = false;
                if (json != null)
                {
                    request.ContentType = "application/json";
                    byte[] payload = Encoding.UTF8.GetBytes(json);
                    request.ContentLength = payload.Length;
                    using (Stream stream = request.GetRequestStream())
                    {
                        stream.Write(payload, 0, payload.Length);
                    }
                }
                using (HttpWebResponse response = (HttpWebResponse)request.GetResponse())
                using (StreamReader reader = new StreamReader(response.GetResponseStream(), Encoding.UTF8))
                {
                    result.Body = reader.ReadToEnd();
                    result.Ok = (int)response.StatusCode >= 200 && (int)response.StatusCode < 300;
                    if (!result.Ok)
                    {
                        result.Error = ExtractError(result.Body) ?? ("HTTP " + ((int)response.StatusCode).ToString(CultureInfo.InvariantCulture));
                    }
                }
            }
            catch (WebException ex)
            {
                HttpWebResponse response = ex.Response as HttpWebResponse;
                if (response != null)
                {
                    try
                    {
                        using (response)
                        using (StreamReader reader = new StreamReader(response.GetResponseStream(), Encoding.UTF8))
                        {
                            string body = reader.ReadToEnd();
                            result.Error = ExtractError(body) ?? ("HTTP " + ((int)response.StatusCode).ToString(CultureInfo.InvariantCulture));
                        }
                    }
                    catch
                    {
                        result.Error = ex.Message;
                    }
                }
                else
                {
                    result.Error = ex.Message;
                }
            }
            catch (Exception ex)
            {
                result.Error = ex.Message;
            }
            return result;
        }

        private static string ExtractError(string body)
        {
            if (string.IsNullOrEmpty(body)) return null;
            Match match = Regex.Match(body, "\"error\"\\s*:\\s*\"((?:\\\\.|[^\"\\\\])*)\"");
            if (!match.Success) return null;
            return Unescape(match.Groups[1].Value);
        }

        private static string Unescape(string text)
        {
            StringBuilder builder = new StringBuilder();
            for (int i = 0; i < text.Length; i++)
            {
                char c = text[i];
                if (c != '\\' || i + 1 >= text.Length)
                {
                    builder.Append(c);
                    continue;
                }
                char next = text[++i];
                switch (next)
                {
                    case 'n': builder.Append('\n'); break;
                    case 'r': builder.Append('\r'); break;
                    case 't': builder.Append('\t'); break;
                    case '"': builder.Append('"'); break;
                    case '\\': builder.Append('\\'); break;
                    case '/': builder.Append('/'); break;
                    case 'u':
                        if (i + 4 < text.Length)
                        {
                            string hex = text.Substring(i + 1, 4);
                            ushort code;
                            if (ushort.TryParse(hex, NumberStyles.HexNumber, CultureInfo.InvariantCulture, out code))
                            {
                                builder.Append((char)code);
                                i += 4;
                            }
                            else
                            {
                                builder.Append(next);
                            }
                        }
                        else
                        {
                            builder.Append(next);
                        }
                        break;
                    default: builder.Append(next); break;
                }
            }
            return builder.ToString();
        }
    }

    /// <summary>Picks the dashboard port: LILT_PORT when valid, otherwise 43820 or the next free one.</summary>
    internal static class PortChooser
    {
        public const int DefaultPort = 43820;

        public static int Choose()
        {
            string raw = Environment.GetEnvironmentVariable("LILT_PORT");
            int requested;
            if (!string.IsNullOrEmpty(raw) && int.TryParse(raw.Trim(), NumberStyles.Integer, CultureInfo.InvariantCulture, out requested) && requested >= 1 && requested <= 65535)
            {
                return requested;
            }
            for (int port = DefaultPort; port <= DefaultPort + 40; port++)
            {
                if (IsFree(port)) return port;
            }
            try
            {
                TcpListener listener = new TcpListener(IPAddress.Loopback, 0);
                listener.Start();
                int free = ((IPEndPoint)listener.LocalEndpoint).Port;
                listener.Stop();
                return free;
            }
            catch
            {
                return DefaultPort;
            }
        }

        private static bool IsFree(int port)
        {
            TcpListener listener = null;
            try
            {
                listener = new TcpListener(IPAddress.Loopback, port);
                listener.Start();
                return true;
            }
            catch (SocketException)
            {
                return false;
            }
            catch
            {
                return false;
            }
            finally
            {
                if (listener != null)
                {
                    try { listener.Stop(); } catch { }
                }
            }
        }
    }

    /// <summary>Per-user Start with Windows entry (no administrator rights needed).</summary>
    internal static class StartupRegistry
    {
        private const string RunKey = @"Software\Microsoft\Windows\CurrentVersion\Run";
        private const string ValueName = "Lilt";

        public static bool IsEnabled()
        {
            try
            {
                using (RegistryKey key = Registry.CurrentUser.OpenSubKey(RunKey, false))
                {
                    if (key == null) return false;
                    string value = key.GetValue(ValueName) as string;
                    return !string.IsNullOrEmpty(value);
                }
            }
            catch
            {
                return false;
            }
        }

        public static bool SetEnabled(bool enable)
        {
            try
            {
                using (RegistryKey key = Registry.CurrentUser.CreateSubKey(RunKey))
                {
                    if (key == null) return false;
                    if (enable)
                    {
                        key.SetValue(ValueName, "\"" + Application.ExecutablePath + "\" --tray", RegistryValueKind.String);
                    }
                    else
                    {
                        key.DeleteValue(ValueName, false);
                    }
                    return true;
                }
            }
            catch
            {
                return false;
            }
        }
    }

    /// <summary>
    /// Owns the hidden background process (LiltBackend.exe, the Node service).
    /// It is started with no console window and stopped by asking it to quit
    /// cleanly through POST /api/app/quit, so statistics, Discord and logs are
    /// finished properly. Kill is only the last resort.
    /// </summary>
    internal sealed class BackendService : IDisposable
    {
        private readonly string exePath;
        private readonly string helperPath;
        private readonly string updateDir;
        private readonly int port;
        private readonly object outputLock = new object();
        private readonly StringBuilder output = new StringBuilder();
        private Process process;
        private volatile bool stopping;
        private volatile bool exitedUnexpectedly;
        private int lastExitCode;

        public BackendService(string exePath, int port, string helperPath, string updateDir)
        {
            this.exePath = exePath;
            this.port = port;
            this.helperPath = helperPath;
            this.updateDir = updateDir;
        }

        public bool IsRunning
        {
            get
            {
                Process current = process;
                if (current == null) return false;
                try { return !current.HasExited; } catch { return false; }
            }
        }

        public bool ExitedUnexpectedly { get { return exitedUnexpectedly; } }
        public int LastExitCode { get { return lastExitCode; } }

        public string OutputTail
        {
            get
            {
                lock (outputLock)
                {
                    string text = output.ToString().Trim();
                    if (text.Length > 1600) text = text.Substring(text.Length - 1600);
                    return text;
                }
            }
        }

        public void Start()
        {
            stopping = false;
            exitedUnexpectedly = false;
            lastExitCode = 0;
            lock (outputLock) { output.Length = 0; }

            ProcessStartInfo info = new ProcessStartInfo();
            info.FileName = exePath;
            info.Arguments = "--no-open";
            info.WorkingDirectory = Path.GetDirectoryName(exePath);
            info.UseShellExecute = false;
            info.CreateNoWindow = true;
            info.WindowStyle = ProcessWindowStyle.Hidden;
            info.RedirectStandardOutput = true;
            info.RedirectStandardError = true;
            info.StandardOutputEncoding = Encoding.UTF8;
            info.StandardErrorEncoding = Encoding.UTF8;
            info.EnvironmentVariables["LILT_PORT"] = port.ToString(CultureInfo.InvariantCulture);
            info.EnvironmentVariables["LILT_NO_OPEN"] = "1";
            info.EnvironmentVariables["LILT_PARENT_PID"] = Process.GetCurrentProcess().Id.ToString(CultureInfo.InvariantCulture);
            info.EnvironmentVariables["LILT_HOSTED"] = "1";
            info.EnvironmentVariables["LILT_DESKTOP_HOST"] = "1";
            info.EnvironmentVariables["LILT_UPDATE_CHECK"] = "1";
            info.EnvironmentVariables["LILT_EXE_PATH"] = Application.ExecutablePath;
            info.EnvironmentVariables["LILT_UPDATE_DIR"] = updateDir;
            if (!string.IsNullOrEmpty(helperPath)) info.EnvironmentVariables["LILT_MEDIA_HELPER"] = helperPath;
            // Lilt's live heap is a few megabytes; capping V8's old space at 80 MB
            // keeps the background service from expanding its heap during a long
            // tray soak (about 3 MB lower private working set; same low CPU).
            info.EnvironmentVariables["NODE_OPTIONS"] = "--max-old-space-size=80";
            // Isolated test/development instances keep their safety copies beside their test data.
            string dataDir = Environment.GetEnvironmentVariable("LILT_DATA_DIR");
            if (!string.IsNullOrEmpty(dataDir) && string.IsNullOrEmpty(Environment.GetEnvironmentVariable("LILT_BACKUP_DIR")))
            {
                info.EnvironmentVariables["LILT_BACKUP_DIR"] = Path.Combine(dataDir, "backups");
            }

            Process child = new Process();
            child.StartInfo = info;
            child.EnableRaisingEvents = true;
            child.OutputDataReceived += delegate(object sender, DataReceivedEventArgs e) { Capture(e.Data); };
            child.ErrorDataReceived += delegate(object sender, DataReceivedEventArgs e) { Capture(e.Data); };
            child.Exited += delegate(object sender, EventArgs e)
            {
                if (sender != process) return;
                try { lastExitCode = ((Process)sender).ExitCode; } catch { }
                if (!stopping) exitedUnexpectedly = true;
            };
            process = child;
            try
            {
                child.Start();
            }
            catch
            {
                process = null;
                try { child.Dispose(); } catch { }
                throw;
            }
            child.BeginOutputReadLine();
            child.BeginErrorReadLine();
        }

        private void Capture(string line)
        {
            if (line == null) return;
            lock (outputLock)
            {
                output.AppendLine(line);
                if (output.Length > 4000) output.Remove(0, output.Length - 4000);
            }
        }

        public bool WaitForHealthy(int timeoutMs)
        {
            Stopwatch watch = Stopwatch.StartNew();
            string healthUrl = "http://127.0.0.1:" + port.ToString(CultureInfo.InvariantCulture) + "/api/health";
            while (watch.ElapsedMilliseconds < timeoutMs)
            {
                Process current = process;
                if (current == null) return false;
                bool exited = false;
                try { exited = current.HasExited; } catch { exited = true; }
                if (exited) return false;
                HttpResult result = Http.Get(healthUrl, 500);
                if (result.Ok && !string.IsNullOrEmpty(result.Body) && result.Body.Contains("\"app\":\"lilt\"")) return true;
                Thread.Sleep(150);
            }
            return false;
        }

        public void ConsumeUnexpectedExit()
        {
            exitedUnexpectedly = false;
            Process current = process;
            process = null;
            if (current != null)
            {
                try { current.Dispose(); } catch { }
            }
        }

        public void Stop()
        {
            stopping = true;
            Process current = process;
            process = null;
            if (current == null) return;
            try
            {
                string quitUrl = "http://127.0.0.1:" + port.ToString(CultureInfo.InvariantCulture) + "/api/app/stop";
                Http.PostJson(quitUrl, "{}", 1500);
                bool exited = false;
                try { exited = current.WaitForExit(6000); } catch { exited = true; }
                if (!exited)
                {
                    try { current.Kill(); } catch { }
                    try { current.WaitForExit(2000); } catch { }
                }
            }
            finally
            {
                try { current.Dispose(); } catch { }
            }
        }

        public void Dispose()
        {
            Stop();
        }
    }

    /// <summary>
    /// Opens a URL in the user's default browser through a clean environment.
    /// Removing LILT_*/WEBVIEW2_* variables matters for test/isolated instances:
    /// anything launched from that browser (including a downloaded Lilt.exe)
    /// must never inherit a temporary data folder, port or test profile.
    /// </summary>
    internal static class ShellOpen
    {
        public static void Url(string url)
        {
            if (string.IsNullOrEmpty(url)) return;
            ProcessStartInfo info = new ProcessStartInfo();
            info.FileName = Path.Combine(Environment.SystemDirectory, "cmd.exe");
            info.Arguments = "/c start \"\" \"" + url.Replace("\"", "") + "\"";
            info.UseShellExecute = false;
            info.CreateNoWindow = true;
            info.WindowStyle = ProcessWindowStyle.Hidden;
            string[] keys = new string[info.EnvironmentVariables.Keys.Count];
            info.EnvironmentVariables.Keys.CopyTo(keys, 0);
            for (int i = 0; i < keys.Length; i++)
            {
                string key = keys[i];
                if (key.StartsWith("LILT_", StringComparison.OrdinalIgnoreCase)
                    || key.StartsWith("WEBVIEW2_", StringComparison.OrdinalIgnoreCase))
                {
                    info.EnvironmentVariables.Remove(key);
                }
            }
            Process.Start(info);
        }
    }

    /// <summary>Small helpers for the flat JSON replies the local service sends.</summary>
    internal static class MiniJson
    {
        public static string GetString(string json, string key)
        {
            if (string.IsNullOrEmpty(json)) return null;
            Match match = Regex.Match(json, "\"" + Regex.Escape(key) + "\"\\s*:\\s*(?:\"((?:\\\\.|[^\"\\\\])*)\"|null)");
            if (!match.Success) return null;
            if (match.Groups[1].Length == 0) return "";
            return Unescape(match.Groups[1].Value);
        }

        public static bool GetBool(string json, string key, bool fallback)
        {
            if (string.IsNullOrEmpty(json)) return fallback;
            Match match = Regex.Match(json, "\"" + Regex.Escape(key) + "\"\\s*:\\s*(true|false)");
            if (!match.Success) return fallback;
            return match.Groups[1].Value == "true";
        }

        public static double GetDouble(string json, string key, double fallback)
        {
            if (string.IsNullOrEmpty(json)) return fallback;
            Match match = Regex.Match(json, "\"" + Regex.Escape(key) + "\"\\s*:\\s*(-?\\d+(?:\\.\\d+)?(?:[eE][+-]?\\d+)?)");
            double value;
            if (!match.Success) return fallback;
            if (!double.TryParse(match.Groups[1].Value, NumberStyles.Float, CultureInfo.InvariantCulture, out value)) return fallback;
            return value;
        }

        public static string GetObject(string json, string key)
        {
            if (string.IsNullOrEmpty(json)) return null;
            Match match = Regex.Match(json, "\"" + Regex.Escape(key) + "\"\\s*:\\s*\\{");
            if (!match.Success) return null;
            int start = match.Index + match.Length - 1;
            int depth = 0;
            bool inString = false;
            bool escaped = false;
            for (int i = start; i < json.Length; i++)
            {
                char c = json[i];
                if (inString)
                {
                    if (escaped) escaped = false;
                    else if (c == '\\') escaped = true;
                    else if (c == '"') inString = false;
                    continue;
                }
                if (c == '"') { inString = true; continue; }
                if (c == '{') depth++;
                else if (c == '}')
                {
                    depth--;
                    if (depth == 0) return json.Substring(start, i - start + 1);
                }
            }
            return null;
        }

        private static string Unescape(string text)
        {
            StringBuilder builder = new StringBuilder();
            for (int i = 0; i < text.Length; i++)
            {
                char c = text[i];
                if (c != '\\' || i + 1 >= text.Length)
                {
                    builder.Append(c);
                    continue;
                }
                char next = text[++i];
                switch (next)
                {
                    case 'n': builder.Append('\n'); break;
                    case 'r': builder.Append('\r'); break;
                    case 't': builder.Append('\t'); break;
                    case '"': builder.Append('"'); break;
                    case '\\': builder.Append('\\'); break;
                    case '/': builder.Append('/'); break;
                    case 'u':
                        if (i + 4 < text.Length)
                        {
                            ushort code;
                            if (ushort.TryParse(text.Substring(i + 1, 4), NumberStyles.HexNumber, CultureInfo.InvariantCulture, out code))
                            {
                                builder.Append((char)code);
                                i += 4;
                            }
                        }
                        break;
                    default: builder.Append(next); break;
                }
            }
            return builder.ToString();
        }
    }

    /// <summary>
    /// Runs from the freshly downloaded Lilt.exe as
    /// <c>Lilt.exe --apply-update &lt;oldPid&gt; &lt;targetPath&gt;</c>. It waits for the old
    /// app to exit, swaps itself into the old location and starts it again.
    /// The user's data folder is never touched.
    /// </summary>
    internal static class SelfUpdater
    {
        public static int ApplyUpdate(string oldPidText, string targetPath)
        {
            HostLog.Init(HostPaths.DataDir());
            string target = targetPath;
            try
            {
                target = Path.GetFullPath(targetPath);
                if (!string.Equals(Path.GetFileName(target), "Lilt.exe", StringComparison.OrdinalIgnoreCase))
                {
                    throw new InvalidOperationException("The update target is not Lilt.exe.");
                }
                string source = Path.GetFullPath(Application.ExecutablePath);
                int oldPid;
                if (!int.TryParse(oldPidText, NumberStyles.Integer, CultureInfo.InvariantCulture, out oldPid) || oldPid <= 0)
                {
                    throw new InvalidOperationException("The updater did not receive a valid Lilt process id.");
                }
                HostLog.Write("Updater started for " + target + " (waiting for PID " + oldPid.ToString(CultureInfo.InvariantCulture) + ").");

                Stopwatch wait = Stopwatch.StartNew();
                while (wait.ElapsedMilliseconds < 25000)
                {
                    try
                    {
                        Process old = Process.GetProcessById(oldPid);
                        if (old.HasExited) break;
                    }
                    catch (ArgumentException)
                    {
                        break;
                    }
                    Thread.Sleep(120);
                }

                if (string.Equals(source, target, StringComparison.OrdinalIgnoreCase))
                {
                    Launch(target);
                    return 0;
                }

                string temp = target + ".update.tmp";
                string backup = target + ".old";
                bool replaced = false;
                Exception lastError = null;
                Stopwatch retry = Stopwatch.StartNew();
                while (retry.ElapsedMilliseconds < 30000 && !replaced)
                {
                    try
                    {
                        // If an earlier fallback moved the original aside but could
                        // not finish, put it back before trying again.
                        if (!File.Exists(target) && File.Exists(backup))
                        {
                            try { File.Move(backup, target); } catch { }
                        }
                        File.Copy(source, temp, true);
                        try
                        {
                            if (File.Exists(backup)) File.Delete(backup);
                            File.Replace(temp, target, backup, true);
                            replaced = true;
                        }
                        catch (Exception replaceError)
                        {
                            // Rollback-safe fallback for filesystems that do not
                            // support ReplaceFile: move the old Lilt.exe aside,
                            // move the new one in, and restore the old one if that
                            // fails. The old executable is never deleted first.
                            bool hadOriginal = File.Exists(target);
                            bool movedOriginal = false;
                            lastError = replaceError;
                            if (hadOriginal)
                            {
                                File.Move(target, backup);
                                movedOriginal = true;
                            }
                            try
                            {
                                File.Move(temp, target);
                                replaced = true;
                            }
                            catch (Exception moveError)
                            {
                                lastError = moveError;
                                if (movedOriginal)
                                {
                                    try
                                    {
                                        if (File.Exists(target)) File.Delete(target);
                                        File.Move(backup, target);
                                    }
                                    catch (Exception restoreError)
                                    {
                                        lastError = restoreError;
                                    }
                                }
                            }
                        }
                    }
                    catch (Exception ex)
                    {
                        lastError = ex;
                    }
                    if (!replaced)
                    {
                        try { if (File.Exists(temp)) File.Delete(temp); } catch { }
                        Thread.Sleep(350);
                    }
                }
                try { if (File.Exists(temp)) File.Delete(temp); } catch { }

                if (!replaced)
                {
                    // Never throw away the only remaining copy: if the fallback
                    // moved the old exe aside and restoring failed, keep the .old
                    // file where the user (or a later run) can recover it.
                    try
                    {
                        if (!File.Exists(target) && File.Exists(backup)) File.Move(backup, target);
                    }
                    catch (Exception restoreError)
                    {
                        lastError = restoreError;
                    }
                    string detail = lastError != null ? lastError.Message : "unknown error";
                    if (!File.Exists(target) && File.Exists(backup))
                    {
                        detail += " (the previous Lilt.exe is kept at " + backup + ")";
                    }
                    HostLog.Write("Updater could not replace Lilt.exe: " + detail);
                    if (File.Exists(target)) Launch(target);
                    return 1;
                }
                try { if (File.Exists(backup)) File.Delete(backup); } catch { }
                HostLog.Write("Update installed; starting Lilt " + HostInfo.Version + ".");
                Launch(target);
                return 0;
            }
            catch (Exception ex)
            {
                HostLog.Write("Updater failed: " + ex.Message);
                try { if (!string.IsNullOrEmpty(target) && File.Exists(target)) Launch(target); } catch { }
                return 1;
            }
        }

        private static void Launch(string path)
        {
            // Start the exe directly. ShellExecute can ask for write access to
            // the install folder, which a read-only/permission-limited folder
            // refuses; CreateProcess only needs read/execute to start Lilt.
            ProcessStartInfo info = new ProcessStartInfo(path);
            info.UseShellExecute = false;
            info.WorkingDirectory = Path.GetDirectoryName(path);
            Process.Start(info);
        }
    }
}
