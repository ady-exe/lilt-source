using System;
using System.Collections.Concurrent;
using System.Diagnostics;
using System.Globalization;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using Windows.Foundation;
using Windows.Media.Control;

namespace LiltMedia
{
    /// <summary>
    /// Small, low-memory helper around Windows' System Media Transport Controls.
    /// It reads the Spotify desktop app's media session, prints one JSON sample
    /// per poll and accepts playback commands on stdin. The Node service starts
    /// it once and keeps it for the lifetime of the app; closing stdin stops it.
    /// </summary>
    internal static class Program
    {
        private static readonly object OutputLock = new object();
        private static readonly ConcurrentQueue<string> Commands = new ConcurrentQueue<string>();
        private static GlobalSystemMediaTransportControlsSessionManager manager;
        private static volatile bool inputClosed;
        private static volatile bool stopRequested;
        private static int lastManagerRefresh = Environment.TickCount;
        private static int pollMs = 120;
        private static int parentPid;
        private static int pollsSinceCollect;

        private static int Main(string[] args)
        {
            for (int i = 0; i < args.Length; i++)
            {
                if (string.Equals(args[i], "--poll", StringComparison.OrdinalIgnoreCase) && i + 1 < args.Length)
                {
                    int value;
                    if (int.TryParse(args[i + 1], NumberStyles.Integer, CultureInfo.InvariantCulture, out value)) pollMs = Math.Max(50, Math.Min(1000, value));
                    i++;
                }
                else if (string.Equals(args[i], "--parent", StringComparison.OrdinalIgnoreCase) && i + 1 < args.Length)
                {
                    int.TryParse(args[i + 1], NumberStyles.Integer, CultureInfo.InvariantCulture, out parentPid);
                    i++;
                }
            }

            Thread input = new Thread(ReadCommands);
            input.IsBackground = true;
            input.Name = "lilt-media-input";
            input.Start();

            try
            {
                manager = Await(GlobalSystemMediaTransportControlsSessionManager.RequestAsync());
                lastManagerRefresh = Environment.TickCount;
                Send("{\"ok\":true,\"ready\":true}");
            }
            catch (Exception ex)
            {
                SendError(ex);
            }

            while (!stopRequested && !inputClosed)
            {
                if (parentPid > 0 && !ParentAlive()) break;

                string command;
                bool handled = false;
                while (!stopRequested && Commands.TryDequeue(out command))
                {
                    handled = true;
                    HandleCommand(command);
                }
                if (stopRequested) break;
                if (handled) continue;

                Sample();
                ReleaseWinRtGarbage();
                SleepUnlessCommanded();
            }
            return 0;
        }

        /// <summary>
        /// WinRT session/media objects are runtime-callable wrappers with native
        /// buffers that are only released by finalizers. This process has a tiny
        /// managed heap, so the GC can otherwise wait minutes while native memory
        /// grows by a megabyte a second. Collect briefly every few seconds to
        /// keep the helper flat (usually 30-45 MB) for the whole session.
        /// </summary>
        private static void ReleaseWinRtGarbage()
        {
            pollsSinceCollect++;
            if (pollsSinceCollect < 40) return;
            pollsSinceCollect = 0;
            GC.Collect();
            GC.WaitForPendingFinalizers();
            GC.Collect();
        }

        private static void ReadCommands()
        {
            try
            {
                string line;
                while ((line = Console.In.ReadLine()) != null)
                {
                    if (!string.IsNullOrWhiteSpace(line)) Commands.Enqueue(line);
                }
            }
            catch
            {
                // A closed pipe just means Lilt no longer needs the helper.
            }
            inputClosed = true;
        }

        private static bool ParentAlive()
        {
            try
            {
                Process parent = Process.GetProcessById(parentPid);
                return !parent.HasExited;
            }
            catch
            {
                return false;
            }
        }

        private static void SleepUnlessCommanded()
        {
            int waited = 0;
            while (waited < pollMs && !stopRequested && !inputClosed && Commands.IsEmpty)
            {
                int slice = Math.Min(15, pollMs - waited);
                Thread.Sleep(slice);
                waited += slice;
            }
        }

        private static void Sample()
        {
            try
            {
                GlobalSystemMediaTransportControlsSession session = FindSpotify();
                if (session == null)
                {
                    if (unchecked(Environment.TickCount - lastManagerRefresh) > 2000)
                    {
                        manager = null;
                        lastManagerRefresh = Environment.TickCount;
                        session = FindSpotify();
                    }
                }
                if (session == null)
                {
                    Send("{\"ok\":true,\"found\":false}");
                    return;
                }

                GlobalSystemMediaTransportControlsSessionPlaybackInfo playback = session.GetPlaybackInfo();
                string status = playback != null ? playback.PlaybackStatus.ToString().ToLowerInvariant() : "closed";
                if (status == "closed" || status == "stopped")
                {
                    Send("{\"ok\":true,\"found\":false}");
                    return;
                }

                GlobalSystemMediaTransportControlsSessionMediaProperties media = Await(session.TryGetMediaPropertiesAsync());
                string title = Clean(media.Title);
                string artist = Clean(media.Artist);
                if (artist.Length == 0) artist = Clean(media.AlbumArtist);
                if (title.Length == 0 && artist.Length == 0)
                {
                    Send("{\"ok\":true,\"found\":false}");
                    return;
                }

                GlobalSystemMediaTransportControlsSessionTimelineProperties timeline = session.GetTimelineProperties();
                DateTimeOffset now = DateTimeOffset.UtcNow;
                double startMs = timeline.StartTime.TotalMilliseconds;
                double endMs = timeline.EndTime.TotalMilliseconds;
                double durationMs = Math.Max(0, endMs - startMs);
                double rawMs = timeline.Position.TotalMilliseconds - startMs;
                double positionMs = rawMs;
                if (status == "playing" && durationMs > 0)
                {
                    double ageMs = (now - timeline.LastUpdatedTime).TotalMilliseconds;
                    if (ageMs > 0) positionMs += ageMs;
                }
                if (positionMs < 0) positionMs = 0;
                if (durationMs > 0 && positionMs > durationMs) positionMs = durationMs;

                GlobalSystemMediaTransportControlsSessionPlaybackControls controls = playback.Controls;
                StringBuilder json = new StringBuilder();
                json.Append("{\"ok\":true,\"found\":true");
                json.Append(",\"title\":").Append(Quote(title));
                json.Append(",\"artist\":").Append(Quote(artist));
                json.Append(",\"album\":").Append(Quote(Clean(media.AlbumTitle)));
                json.Append(",\"status\":").Append(Quote(status));
                json.Append(",\"positionMs\":").Append(Math.Round(positionMs).ToString(CultureInfo.InvariantCulture));
                json.Append(",\"durationMs\":").Append(Math.Round(durationMs).ToString(CultureInfo.InvariantCulture));
                json.Append(",\"rawPositionMs\":").Append(Math.Round(rawMs).ToString(CultureInfo.InvariantCulture));
                json.Append(",\"timelineUpdatedAt\":").Append(timeline.LastUpdatedTime.ToUnixTimeMilliseconds().ToString(CultureInfo.InvariantCulture));
                json.Append(",\"sampledAt\":").Append(now.ToUnixTimeMilliseconds().ToString(CultureInfo.InvariantCulture));
                json.Append(",\"controls\":{");
                json.Append("\"playPause\":").Append(controls != null && controls.IsPlayPauseToggleEnabled ? "true" : "false");
                json.Append(",\"next\":").Append(controls != null && controls.IsNextEnabled ? "true" : "false");
                json.Append(",\"previous\":").Append(controls != null && controls.IsPreviousEnabled ? "true" : "false");
                json.Append(",\"seek\":").Append(controls != null && controls.IsPlaybackPositionEnabled ? "true" : "false");
                json.Append("}}");
                Send(json.ToString());
            }
            catch (Exception ex)
            {
                manager = null;
                lastManagerRefresh = Environment.TickCount;
                SendError(ex);
            }
        }

        private static void HandleCommand(string line)
        {
            Match idMatch = Regex.Match(line, "\"id\"\\s*:\\s*(\\d+)");
            Match actionMatch = Regex.Match(line, "\"action\"\\s*:\\s*\"([^\"]+)\"");
            string id = idMatch.Success ? idMatch.Groups[1].Value : "0";
            string action = actionMatch.Success ? actionMatch.Groups[1].Value : "";
            if (action == "quit")
            {
                stopRequested = true;
                Send("{\"ok\":true,\"id\":" + id + ",\"done\":true}");
                return;
            }

            try
            {
                GlobalSystemMediaTransportControlsSession session = FindSpotify();
                if (session == null)
                {
                    SendCommandError(id, "Spotify is not open in the desktop app.");
                    return;
                }

                bool ok;
                if (action == "playPause")
                {
                    ok = Await(session.TryTogglePlayPauseAsync());
                }
                else if (action == "next")
                {
                    ok = Await(session.TrySkipNextAsync());
                }
                else if (action == "previous")
                {
                    ok = Await(session.TrySkipPreviousAsync());
                }
                else if (action == "seek")
                {
                    Match positionMatch = Regex.Match(line, "\"positionMs\"\\s*:\\s*(-?\\d+(?:\\.\\d+)?)");
                    double requested = 0;
                    if (positionMatch.Success) double.TryParse(positionMatch.Groups[1].Value, NumberStyles.Float, CultureInfo.InvariantCulture, out requested);
                    GlobalSystemMediaTransportControlsSessionPlaybackInfo playback = session.GetPlaybackInfo();
                    if (playback == null || playback.Controls == null || !playback.Controls.IsPlaybackPositionEnabled)
                    {
                        SendCommandError(id, "Spotify cannot change the position of this track right now.");
                        return;
                    }
                    GlobalSystemMediaTransportControlsSessionTimelineProperties timeline = session.GetTimelineProperties();
                    double startMs = timeline.StartTime.TotalMilliseconds;
                    double durationMs = Math.Max(0, timeline.EndTime.TotalMilliseconds - startMs);
                    if (requested < 0) requested = 0;
                    if (durationMs > 0 && requested > durationMs) requested = durationMs;
                    long targetTicks = timeline.StartTime.Ticks + (long)Math.Round(requested * 10000.0);
                    ok = Await(session.TryChangePlaybackPositionAsync(targetTicks));
                }
                else
                {
                    SendCommandError(id, "Unknown playback command.");
                    return;
                }

                if (ok)
                {
                    Send("{\"ok\":true,\"id\":" + id + ",\"done\":true}");
                }
                else
                {
                    string message = action == "seek"
                        ? "Spotify could not move to that point in the song."
                        : "Spotify did not accept that playback command.";
                    SendCommandError(id, message);
                }
            }
            catch (Exception ex)
            {
                manager = null;
                SendCommandError(id, FriendlyError(ex));
            }
        }

        private static string FriendlyError(Exception ex)
        {
            if (ex is TimeoutException) return "Spotify took too long to answer.";
            Exception inner = ex;
            while (inner.InnerException != null) inner = inner.InnerException;
            string message = inner.Message;
            if (string.IsNullOrEmpty(message)) message = ex.Message;
            return message;
        }

        private static GlobalSystemMediaTransportControlsSession FindSpotify()
        {
            if (manager == null)
            {
                manager = Await(GlobalSystemMediaTransportControlsSessionManager.RequestAsync());
                lastManagerRefresh = Environment.TickCount;
            }
            foreach (GlobalSystemMediaTransportControlsSession session in manager.GetSessions())
            {
                try
                {
                    string appId = session.SourceAppUserModelId;
                    if (!string.IsNullOrEmpty(appId) && appId.ToLowerInvariant().Contains("spotify")) return session;
                }
                catch
                {
                    // A session can close between listing and reading it.
                }
            }
            return null;
        }

        private static T Await<T>(IAsyncOperation<T> operation)
        {
            Stopwatch watch = Stopwatch.StartNew();
            while (operation.Status == AsyncStatus.Started)
            {
                if (watch.ElapsedMilliseconds > 5000)
                {
                    try { operation.Cancel(); } catch { }
                    throw new TimeoutException("Spotify took too long to answer.");
                }
                Thread.Sleep(5);
            }
            if (operation.Status != AsyncStatus.Completed)
            {
                throw new InvalidOperationException("Windows media lookup did not finish (" + operation.Status + ").");
            }
            return operation.GetResults();
        }

        private static string Clean(string value)
        {
            if (string.IsNullOrEmpty(value)) return "";
            return Regex.Replace(value, "\\s+", " ").Trim();
        }

        private static string Quote(string value)
        {
            StringBuilder builder = new StringBuilder(value.Length + 8);
            builder.Append('"');
            foreach (char c in value)
            {
                switch (c)
                {
                    case '"': builder.Append("\\\""); break;
                    case '\\': builder.Append("\\\\"); break;
                    case '\b': builder.Append("\\b"); break;
                    case '\f': builder.Append("\\f"); break;
                    case '\n': builder.Append("\\n"); break;
                    case '\r': builder.Append("\\r"); break;
                    case '\t': builder.Append("\\t"); break;
                    default:
                        if (c < ' ') builder.Append("\\u").Append(((int)c).ToString("x4", CultureInfo.InvariantCulture));
                        else builder.Append(c);
                        break;
                }
            }
            builder.Append('"');
            return builder.ToString();
        }

        private static void SendError(Exception ex)
        {
            Send("{\"ok\":false,\"error\":" + Quote(FriendlyError(ex)) + "}");
        }

        private static void SendCommandError(string id, string message)
        {
            Send("{\"ok\":false,\"id\":" + id + ",\"error\":" + Quote(message) + "}");
        }

        private static void Send(string line)
        {
            lock (OutputLock)
            {
                try
                {
                    Console.Out.WriteLine(line);
                    Console.Out.Flush();
                }
                catch
                {
                    // stdout closed: the backend is gone.
                    stopRequested = true;
                }
            }
        }
    }
}
