using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Globalization;
using System.IO;
using System.Net;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;

namespace LiltDesktop
{
    /// <summary>The small JSON snapshot the desktop host reads from /api/host.</summary>
    internal sealed class HostSnapshot
    {
        public bool Playing;
        public bool IsPlaying;
        public string Title = "";
        public string Artist = "";
        public string ArtworkUrl = "";
        public double PositionMs;
        public double DurationMs;
        public bool CanPlayPause;
        public bool CanNext;
        public bool CanPrevious;
        public bool PresencePaused;
        public bool OpenOnPlay;
        public bool MiniPlayer;
        public bool NotifyTrackChange;
        public string Accent = "coral";
        public string ShortcutPlayPause = "";
        public string ShortcutNext = "";
        public string ShortcutPrevious = "";
        public string ShortcutToggleWindow = "";
        public string ShortcutTogglePresence = "";

        public static HostSnapshot Parse(string body)
        {
            HostSnapshot snapshot = new HostSnapshot();
            snapshot.Playing = MiniJson.GetBool(body, "playing", false);
            snapshot.IsPlaying = MiniJson.GetBool(body, "isPlaying", false);
            snapshot.Title = MiniJson.GetString(body, "title") ?? "";
            snapshot.Artist = MiniJson.GetString(body, "artist") ?? "";
            snapshot.ArtworkUrl = MiniJson.GetString(body, "artworkUrl") ?? "";
            snapshot.PositionMs = MiniJson.GetDouble(body, "positionMs", 0);
            snapshot.DurationMs = MiniJson.GetDouble(body, "durationMs", 0);
            snapshot.PresencePaused = MiniJson.GetBool(body, "presencePaused", false);
            snapshot.OpenOnPlay = MiniJson.GetBool(body, "openOnPlay", false);
            snapshot.MiniPlayer = MiniJson.GetBool(body, "miniPlayer", false);
            snapshot.NotifyTrackChange = MiniJson.GetBool(body, "notifyTrackChange", false);
            snapshot.Accent = MiniJson.GetString(body, "accent") ?? "coral";

            string controls = MiniJson.GetObject(body, "controls") ?? "";
            snapshot.CanPlayPause = MiniJson.GetBool(controls, "playPause", false);
            snapshot.CanNext = MiniJson.GetBool(controls, "next", false);
            snapshot.CanPrevious = MiniJson.GetBool(controls, "previous", false);

            string shortcuts = MiniJson.GetObject(body, "shortcuts") ?? "";
            snapshot.ShortcutPlayPause = MiniJson.GetString(shortcuts, "playPause") ?? "";
            snapshot.ShortcutNext = MiniJson.GetString(shortcuts, "next") ?? "";
            snapshot.ShortcutPrevious = MiniJson.GetString(shortcuts, "previous") ?? "";
            snapshot.ShortcutToggleWindow = MiniJson.GetString(shortcuts, "toggleWindow") ?? "";
            snapshot.ShortcutTogglePresence = MiniJson.GetString(shortcuts, "togglePresence") ?? "";
            return snapshot;
        }

        public string ShortcutKey()
        {
            return ShortcutPlayPause + "|" + ShortcutNext + "|" + ShortcutPrevious + "|" + ShortcutToggleWindow + "|" + ShortcutTogglePresence;
        }
    }

    /// <summary>
    /// The accent colours from Customize -> Appearance, mirroring the CSS
    /// variables in dashboard.css so the native widgets match the dashboard.
    /// </summary>
    internal struct AccentPalette
    {
        public Color Accent;
        public Color Soft;
        public Color Second;

        public static AccentPalette For(string name)
        {
            switch ((name ?? "").Trim().ToLowerInvariant())
            {
                case "violet": return Make(0xa7, 0x8b, 0xfa, 0xc4, 0xb5, 0xfd, 0xff, 0x8f, 0xa3);
                case "mint": return Make(0x5e, 0xea, 0xd4, 0xa7, 0xf3, 0xe0, 0x7d, 0xd3, 0xfc);
                case "amber": return Make(0xf6, 0xc1, 0x77, 0xfd, 0xe3, 0xa7, 0xfb, 0x92, 0x3c);
                case "sky": return Make(0x7d, 0xd3, 0xfc, 0xba, 0xe6, 0xfd, 0x81, 0x8c, 0xf8);
                default: return Make(0xff, 0x7a, 0x8a, 0xff, 0xb3, 0x8a, 0xa7, 0x8b, 0xfa);
            }
        }

        private static AccentPalette Make(int ar, int ag, int ab, int sr, int sg, int sb, int tr, int tg, int tb)
        {
            AccentPalette palette;
            palette.Accent = Color.FromArgb(ar, ag, ab);
            palette.Soft = Color.FromArgb(sr, sg, sb);
            palette.Second = Color.FromArgb(tr, tg, tb);
            return palette;
        }

        public static Color WithAlpha(Color color, int alpha)
        {
            int a = Math.Max(0, Math.Min(255, alpha));
            return Color.FromArgb(a, color.R, color.G, color.B);
        }
    }

    /// <summary>Shared drawing helpers for the custom-painted mini-player and toast.</summary>
    internal static class WidgetDraw
    {
        public static GraphicsPath RoundRect(RectangleF rect, float radius)
        {
            GraphicsPath path = new GraphicsPath();
            float diameter = Math.Max(1f, Math.Min(radius * 2f, Math.Min(rect.Width, rect.Height)));
            float r = diameter / 2f;
            path.AddArc(rect.X, rect.Y, diameter, diameter, 180, 90);
            path.AddArc(rect.Right - diameter, rect.Y, diameter, diameter, 270, 90);
            path.AddArc(rect.Right - diameter, rect.Bottom - diameter, diameter, diameter, 0, 90);
            path.AddArc(rect.X, rect.Bottom - diameter, diameter, diameter, 90, 90);
            path.CloseFigure();
            return path;
        }

        public static void FillRound(Graphics g, RectangleF rect, float radius, Brush brush)
        {
            using (GraphicsPath path = RoundRect(rect, radius)) g.FillPath(brush, path);
        }

        public static void StrokeRound(Graphics g, RectangleF rect, float radius, Color color, float width)
        {
            using (GraphicsPath path = RoundRect(rect, radius))
            using (Pen pen = new Pen(color, width)) g.DrawPath(pen, path);
        }

        /// <summary>Three-stop gradient that mirrors the dashboard's accent gradient.</summary>
        public static LinearGradientBrush ThreeStop(RectangleF rect, Color start, Color middle, Color end, float angle)
        {
            LinearGradientBrush brush = new LinearGradientBrush(rect, start, end, angle);
            try
            {
                ColorBlend blend = new ColorBlend(3);
                blend.Colors = new Color[] { start, middle, end };
                blend.Positions = new float[] { 0f, 0.55f, 1f };
                brush.InterpolationColors = blend;
            }
            catch { }
            return brush;
        }

        /// <summary>Draw cover art cropped to fill a rounded rectangle, with a music-note fallback.</summary>
        public static void DrawCover(Graphics g, Image image, RectangleF rect, float radius, bool dim)
        {
            GraphicsState saved = g.Save();
            using (GraphicsPath path = RoundRect(rect, radius))
            {
                g.SetClip(path, CombineMode.Intersect);
                if (image != null)
                {
                    // cover-fit crop, centred
                    float scale = Math.Max(rect.Width / image.Width, rect.Height / image.Height);
                    float w = image.Width * scale;
                    float h = image.Height * scale;
                    float x = rect.X + (rect.Width - w) / 2f;
                    float y = rect.Y + (rect.Height - h) / 2f;
                    PointF[] destination = new PointF[]
                    {
                        new PointF(x, y),
                        new PointF(x + w, y),
                        new PointF(x, y + h)
                    };
                    RectangleF sourceRect = new RectangleF(0, 0, image.Width, image.Height);
                    using (ImageAttributes attributes = new ImageAttributes())
                    {
                        if (dim)
                        {
                            ColorMatrix matrix = new ColorMatrix();
                            matrix.Matrix33 = 0.55f;
                            attributes.SetColorMatrix(matrix);
                        }
                        g.DrawImage(image, destination, sourceRect, GraphicsUnit.Pixel, attributes);
                    }
                }
                else
                {
                    using (LinearGradientBrush brush = new LinearGradientBrush(rect, Color.FromArgb(42, 48, 80), Color.FromArgb(38, 32, 56), 140f))
                    {
                        g.FillRectangle(brush, rect);
                    }
                    using (Font noteFont = new Font("Segoe UI Symbol", Math.Max(12f, rect.Height * 0.42f), FontStyle.Regular, GraphicsUnit.Pixel))
                    using (StringFormat format = new StringFormat())
                    {
                        format.Alignment = StringAlignment.Center;
                        format.LineAlignment = StringAlignment.Center;
                        using (SolidBrush ink = new SolidBrush(dim ? Color.FromArgb(130, 255, 255, 255) : Color.FromArgb(220, 255, 255, 255)))
                        {
                            g.DrawString("\u266A", noteFont, ink, rect, format);
                        }
                    }
                }
            }
            g.Restore(saved);
            StrokeRound(g, new RectangleF(rect.X + 0.5f, rect.Y + 0.5f, rect.Width - 1f, rect.Height - 1f), radius, Color.FromArgb(34, 255, 255, 255), 1f);
        }

        public static void DrawLabel(Graphics g, string text, Font font, Rectangle bounds, Color color, TextFormatFlags flags)
        {
            TextRenderer.DrawText(g, text ?? "", font, bounds, color, flags | TextFormatFlags.NoPrefix | TextFormatFlags.NoPadding | TextFormatFlags.EndEllipsis);
        }

        public static string FormatTime(double ms)
        {
            if (double.IsNaN(ms) || double.IsInfinity(ms) || ms < 0) ms = 0;
            long total = (long)Math.Floor(ms / 1000.0);
            long minutes = total / 60;
            long seconds = total % 60;
            return minutes.ToString(CultureInfo.InvariantCulture) + ":" + seconds.ToString("00", CultureInfo.InvariantCulture);
        }

        public static void DrawMediaIcon(Graphics g, RectangleF box, int kind, Color color)
        {
            // kind 0 = previous, 1 = play, 2 = pause, 3 = next
            using (SolidBrush brush = new SolidBrush(color))
            {
                float cx = box.X + box.Width / 2f;
                float cy = box.Y + box.Height / 2f;
                float w = box.Width;
                float h = box.Height;
                if (kind == 0 || kind == 3)
                {
                    // A triangle and a bar, centred together inside the box.
                    float barW = w * 0.17f;
                    float gap = w * 0.10f;
                    float triW = w - barW - gap - w * 0.04f;
                    float triH = h * 0.62f;
                    if (kind == 0)
                    {
                        float left = cx - w * 0.48f;
                        g.FillRectangle(brush, left, cy - triH / 2f, barW, triH);
                        float triLeft = left + barW + gap;
                        PointF[] tri = new PointF[]
                        {
                            new PointF(triLeft, cy),
                            new PointF(triLeft + triW, cy - triH / 2f),
                            new PointF(triLeft + triW, cy + triH / 2f)
                        };
                        g.FillPolygon(brush, tri);
                    }
                    else
                    {
                        float right = cx + w * 0.48f;
                        g.FillRectangle(brush, right - barW, cy - triH / 2f, barW, triH);
                        float triRight = right - barW - gap;
                        PointF[] tri = new PointF[]
                        {
                            new PointF(triRight, cy),
                            new PointF(triRight - triW, cy - triH / 2f),
                            new PointF(triRight - triW, cy + triH / 2f)
                        };
                        g.FillPolygon(brush, tri);
                    }
                }
                else if (kind == 1)
                {
                    float triW = w * 0.60f;
                    float triH = h * 0.68f;
                    PointF[] tri = new PointF[]
                    {
                        new PointF(cx - triW * 0.34f, cy - triH / 2f),
                        new PointF(cx - triW * 0.34f, cy + triH / 2f),
                        new PointF(cx + triW * 0.66f, cy)
                    };
                    g.FillPolygon(brush, tri);
                }
                else
                {
                    float barW = w * 0.21f;
                    float barH = h * 0.68f;
                    float gap = w * 0.16f;
                    g.FillRectangle(brush, cx - gap / 2f - barW, cy - barH / 2f, barW, barH);
                    g.FillRectangle(brush, cx + gap / 2f, cy - barH / 2f, barW, barH);
                }
            }
        }
    }

    /// <summary>
    /// Downloads cover art once per URL over HTTPS, keeps a few small square
    /// copies in a bounded cache and hands callers their own clones. Cache
    /// entries are disposed when evicted; failed URLs are remembered in a
    /// bounded set so a bad link is not retried on every poll.
    /// </summary>
    internal sealed class ArtworkLoader : IDisposable
    {
        private const int ArtSize = 192;
        private const int MaxEntries = 8;
        private readonly Control dispatcher;
        private readonly object gate = new object();
        private readonly Dictionary<string, Bitmap> cache = new Dictionary<string, Bitmap>(StringComparer.Ordinal);
        private readonly LinkedList<string> lru = new LinkedList<string>();
        private readonly Dictionary<string, List<Action<Bitmap>>> waiting = new Dictionary<string, List<Action<Bitmap>>>(StringComparer.Ordinal);
        private readonly ArtworkFailureCache failed = new ArtworkFailureCache(
            ArtworkPolicy.MaxFailedEntries,
            ArtworkPolicy.FailedUrlTtl,
            delegate { return DateTime.UtcNow.Ticks; });
        private bool disposed;

        public ArtworkLoader(Control dispatcher)
        {
            this.dispatcher = dispatcher;
            try
            {
                ServicePointManager.SecurityProtocol = ServicePointManager.SecurityProtocol | SecurityProtocolType.Tls12;
            }
            catch { }
        }

        /// <summary>Returns an owned copy of a cached cover, or null. Dispose it when done.</summary>
        public Bitmap TakeCachedCopy(string url)
        {
            if (string.IsNullOrEmpty(url)) return null;
            lock (gate)
            {
                Bitmap bitmap;
                if (!cache.TryGetValue(url, out bitmap)) return null;
                lru.Remove(url);
                lru.AddFirst(url);
                return CopyBitmap(bitmap);
            }
        }

        /// <summary>
        /// Calls the callback on the UI thread with an owned cover bitmap, or
        /// null when the URL is invalid, failed or the download failed. The
        /// callback is responsible for disposing a non-null bitmap.
        /// </summary>
        public void Request(string url, Action<Bitmap> callback)
        {
            if (callback == null || disposed) return;
            if (!ArtworkPolicy.IsAllowedUrl(url))
            {
                DeliverNull(callback);
                return;
            }
            bool cached = false;
            bool knownBad = false;
            lock (gate)
            {
                if (disposed) return;
                if (cache.ContainsKey(url))
                {
                    cached = true;
                }
                else if (failed.Contains(url))
                {
                    knownBad = true;
                }
                else
                {
                    List<Action<Bitmap>> list;
                    if (waiting.TryGetValue(url, out list))
                    {
                        list.Add(callback);
                        return;
                    }
                    list = new List<Action<Bitmap>>();
                    list.Add(callback);
                    waiting[url] = list;
                    ThreadPool.QueueUserWorkItem(delegate { Load(url); });
                    return;
                }
            }
            if (cached) DeliverCopy(callback, url);
            else if (knownBad) DeliverNull(callback);
        }

        private void DeliverNull(Action<Bitmap> callback)
        {
            if (disposed) return;
            try
            {
                if (dispatcher.IsHandleCreated && !dispatcher.IsDisposed)
                {
                    dispatcher.BeginInvoke((Action)delegate
                    {
                        if (!disposed) callback(null);
                    });
                }
            }
            catch { }
        }

        private void DeliverCopy(Action<Bitmap> callback, string url)
        {
            if (disposed) return;
            try
            {
                if (dispatcher.IsHandleCreated && !dispatcher.IsDisposed)
                {
                    dispatcher.BeginInvoke((Action)delegate
                    {
                        if (disposed) return;
                        Bitmap copy = TakeCachedCopy(url);
                        callback(copy);
                    });
                }
            }
            catch { }
        }

        private static Bitmap CopyBitmap(Bitmap source)
        {
            try
            {
                return new Bitmap(source);
            }
            catch
            {
                return null;
            }
        }

        private void Load(string url)
        {
            Bitmap scaled = null;
            try
            {
                byte[] bytes = DownloadBytes(url);
                int headerWidth;
                int headerHeight;
                if (ArtworkPolicy.TryReadDimensions(bytes, out headerWidth, out headerHeight))
                {
                    ArtworkPolicy.EnsureDimensions(headerWidth, headerHeight);
                }
                using (MemoryStream memory = new MemoryStream(bytes))
                using (Image source = Image.FromStream(memory, false, true))
                {
                    ArtworkPolicy.EnsureDimensions(source.Width, source.Height);
                    scaled = ScaleCover(source);
                }
            }
            catch
            {
                if (scaled != null) { try { scaled.Dispose(); } catch { } }
                scaled = null;
            }

            List<Action<Bitmap>> callbacks;
            lock (gate)
            {
                if (disposed)
                {
                    if (scaled != null) { try { scaled.Dispose(); } catch { } }
                    return;
                }
                if (scaled == null)
                {
                    failed.Remember(url);
                }
                else
                {
                    if (!cache.ContainsKey(url))
                    {
                        while (cache.Count >= MaxEntries && lru.Last != null)
                        {
                            string oldest = lru.Last.Value;
                            lru.RemoveLast();
                            Bitmap evicted;
                            if (cache.TryGetValue(oldest, out evicted))
                            {
                                cache.Remove(oldest);
                                if (evicted != null)
                                {
                                    try { evicted.Dispose(); } catch { }
                                }
                            }
                        }
                        lru.AddFirst(url);
                        cache[url] = scaled;
                    }
                }
                waiting.TryGetValue(url, out callbacks);
                waiting.Remove(url);
            }
            if (callbacks != null)
            {
                for (int i = 0; i < callbacks.Count; i++)
                {
                    if (scaled != null) DeliverCopy(callbacks[i], url);
                    else DeliverNull(callbacks[i]);
                }
            }
        }

        private static byte[] DownloadBytes(string url)
        {
            string current = url;
            for (int hop = 0; hop <= ArtworkPolicy.MaxRedirects; hop++)
            {
                HttpWebRequest request = (HttpWebRequest)WebRequest.Create(current);
                request.Method = "GET";
                request.Proxy = null;
                request.KeepAlive = false;
                request.Timeout = 5000;
                request.ReadWriteTimeout = 5000;
                request.AllowAutoRedirect = false;
                request.AutomaticDecompression = DecompressionMethods.GZip | DecompressionMethods.Deflate;
                request.UserAgent = "Lilt/" + HostInfo.Version + " (https://github.com/ady-exe/lilt)";
                using (HttpWebResponse response = (HttpWebResponse)request.GetResponse())
                {
                    int status = (int)response.StatusCode;
                    if (status == 301 || status == 302 || status == 303 || status == 307 || status == 308)
                    {
                        if (hop == ArtworkPolicy.MaxRedirects) throw new InvalidOperationException("Too many cover art redirects.");
                        current = ArtworkPolicy.ResolveRedirect(current, response.Headers["Location"]);
                        continue;
                    }
                    if (status < 200 || status >= 300) throw new InvalidOperationException("Cover art request failed.");
                    if (response.ContentLength > ArtworkPolicy.MaxArtworkBytes) throw new InvalidOperationException("Cover art is too large.");
                    using (Stream stream = response.GetResponseStream())
                    using (MemoryStream memory = new MemoryStream())
                    {
                        byte[] buffer = new byte[16384];
                        int read;
                        int total = 0;
                        while ((read = stream.Read(buffer, 0, buffer.Length)) > 0)
                        {
                            total += read;
                            if (total > ArtworkPolicy.MaxArtworkBytes) throw new InvalidOperationException("Cover art is too large.");
                            memory.Write(buffer, 0, read);
                        }
                        return memory.ToArray();
                    }
                }
            }
            throw new InvalidOperationException("Too many cover art redirects.");
        }

        private static Bitmap ScaleCover(Image source)
        {
            Bitmap target = new Bitmap(ArtSize, ArtSize, PixelFormat.Format32bppPArgb);
            try
            {
                using (Graphics g = Graphics.FromImage(target))
                {
                    g.InterpolationMode = InterpolationMode.HighQualityBicubic;
                    g.SmoothingMode = SmoothingMode.HighQuality;
                    g.PixelOffsetMode = PixelOffsetMode.HighQuality;
                    g.CompositingQuality = CompositingQuality.HighQuality;
                    float scale = Math.Max((float)ArtSize / source.Width, (float)ArtSize / source.Height);
                    float w = source.Width * scale;
                    float h = source.Height * scale;
                    float x = (ArtSize - w) / 2f;
                    float y = (ArtSize - h) / 2f;
                    PointF[] destination = new PointF[]
                    {
                        new PointF(x, y),
                        new PointF(x + w, y),
                        new PointF(x, y + h)
                    };
                    g.DrawImage(source, destination, new RectangleF(0, 0, source.Width, source.Height), GraphicsUnit.Pixel);
                }
                return target;
            }
            catch
            {
                try { target.Dispose(); } catch { }
                throw;
            }
        }

        public void Dispose()
        {
            lock (gate)
            {
                if (disposed) return;
                disposed = true;
                foreach (Bitmap bitmap in cache.Values)
                {
                    try { bitmap.Dispose(); } catch { }
                }
                cache.Clear();
                lru.Clear();
                waiting.Clear();
                failed.Clear();
            }
        }
    }

    /// <summary>
    /// Small always-on-top player: custom painted (no child controls) so it adds
    /// only one window and no browser process. Shows art, track, artist, progress
    /// and previous/play-pause/next. Drag to move, click the track to open Lilt.
    /// </summary>
    internal sealed class MiniPlayerForm : Form
    {
        [DllImport("dwmapi.dll")]
        private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attribute, ref int value, int size);

        private const int WmDpiChanged = 0x02E0;
        private const float LogicalWidth = 384f;
        private const float LogicalHeight = 140f;
        private const float LogicalRadius = 22f;
        private const float ArtX = 16f;
        private const float ArtY = 16f;
        private const float ArtSize = 96f;
        private const float TextX = 126f;
        private const float RightEdge = 368f;

        private readonly Action<string> onCommand;
        private readonly Action onOpen;
        private readonly Action onDismiss;
        private readonly System.Windows.Forms.Timer progressTimer;
        private float scale = 1f;
        private bool useRegion = true;
        private AccentPalette palette = AccentPalette.For("coral");

        private string title = "";
        private string artist = "";
        private string artworkUrl = "";
        private Image artwork;
        private bool playing;
        private bool isPlaying;
        private bool canPlayPause;
        private bool canNext;
        private bool canPrevious;
        private double basePositionMs;
        private double durationMs;
        private int anchorTick;

        private int hover = -1; // 0 prev, 1 play, 2 next, 3 close
        private bool dragging;
        private bool dragMoved;
        private Point dragCursorStart;
        private Point dragWindowStart;
        private bool allowClose;

        public MiniPlayerForm(Action<string> onCommand, Action onOpen, Action onDismiss)
        {
            this.onCommand = onCommand;
            this.onOpen = onOpen;
            this.onDismiss = onDismiss;
            Text = "Lilt mini-player";
            FormBorderStyle = FormBorderStyle.None;
            ShowInTaskbar = false;
            TopMost = true;
            MaximizeBox = false;
            MinimizeBox = false;
            StartPosition = FormStartPosition.Manual;
            BackColor = Color.FromArgb(12, 15, 28);
            DoubleBuffered = true;
            SetStyle(ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.UserPaint | ControlStyles.ResizeRedraw, true);
            AccessibleName = "Lilt mini-player";
            progressTimer = new System.Windows.Forms.Timer();
            progressTimer.Interval = 250;
            progressTimer.Tick += delegate
            {
                if (Visible && isPlaying) Invalidate();
            };
        }

        public string ArtworkUrl { get { return artworkUrl; } }

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            try
            {
                using (Graphics g = CreateGraphics()) scale = Math.Max(1f, g.DpiX / 96f);
            }
            catch { scale = 1f; }
            ClientSize = new Size((int)Math.Round(LogicalWidth * scale), (int)Math.Round(LogicalHeight * scale));
            // Let Windows 11 round the window itself (smooth, no region edges).
            // Only fall back to a rounded region on systems that ignore it.
            useRegion = true;
            try
            {
                int preference = 2; // DWMWCP_ROUND
                if (DwmSetWindowAttribute(Handle, 33, ref preference, sizeof(int)) == 0) useRegion = false;
            }
            catch { useRegion = true; }
            if (useRegion) ApplyRegion();
            else ClearRegion();
        }

        private void ClearRegion()
        {
            try
            {
                Region old = Region;
                Region = null;
                if (old != null) old.Dispose();
            }
            catch { }
        }

        private void ApplyRegion()
        {
            try
            {
                using (GraphicsPath path = WidgetDraw.RoundRect(new RectangleF(0, 0, Width, Height), LogicalRadius * scale))
                {
                    Region old = Region;
                    Region = new Region(path);
                    if (old != null) old.Dispose();
                }
            }
            catch { }
        }

        protected override void WndProc(ref Message m)
        {
            if (m.Msg == WmDpiChanged)
            {
                int dpi = (int)(((long)m.WParam >> 16) & 0xFFFF);
                base.WndProc(ref m);
                scale = Math.Max(1f, (dpi > 0 ? dpi : 96) / 96f);
                ClientSize = new Size((int)Math.Round(LogicalWidth * scale), (int)Math.Round(LogicalHeight * scale));
                if (useRegion) ApplyRegion();
                else ClearRegion();
                if (Visible) ClampToWorkingArea();
                Invalidate();
                return;
            }
            base.WndProc(ref m);
        }

        private void ClampToWorkingArea()
        {
            Rectangle bounds = Screen.FromControl(this).WorkingArea;
            int x = Math.Max(bounds.Left, Math.Min(Location.X, bounds.Right - Width));
            int y = Math.Max(bounds.Top, Math.Min(Location.Y, bounds.Bottom - Height));
            Location = new Point(x, y);
        }

        protected override void OnResize(EventArgs e)
        {
            base.OnResize(e);
            if (useRegion) ApplyRegion();
        }

        protected override void OnPaintBackground(PaintEventArgs e)
        {
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            Graphics g = e.Graphics;
            float s = scale;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.PixelOffsetMode = PixelOffsetMode.HighQuality;

            Color accent = palette.Accent;
            Color soft = palette.Soft;
            Color second = palette.Second;
            RectangleF full = new RectangleF(0f, 0f, LogicalWidth * s, LogicalHeight * s);

            // Dark base, then a diagonal wash in the chosen accent and a faint
            // second-accent glow, so the window follows Customize -> Appearance.
            // No border stroke: Windows does the rounded corners without leaving
            // an outline around them.
            using (LinearGradientBrush background = new LinearGradientBrush(new RectangleF(0f, 0f, full.Width, full.Height + 1f), Color.FromArgb(23, 27, 48), Color.FromArgb(11, 14, 27), 90f))
            {
                g.FillRectangle(background, full);
            }
            using (LinearGradientBrush wash = new LinearGradientBrush(new RectangleF(0f, 0f, full.Width, full.Height), AccentPalette.WithAlpha(accent, 72), AccentPalette.WithAlpha(soft, 0), 28f))
            {
                g.FillRectangle(wash, full);
            }
            using (LinearGradientBrush glow = new LinearGradientBrush(new RectangleF(0f, full.Height * 0.35f, full.Width, full.Height * 0.65f + 1f), AccentPalette.WithAlpha(second, 0), AccentPalette.WithAlpha(second, 26), 90f))
            {
                g.FillRectangle(glow, new RectangleF(0f, full.Height * 0.35f, full.Width, full.Height * 0.65f));
            }

            // Cover art with a soft drop shadow.
            RectangleF artRect = new RectangleF(ArtX * s, ArtY * s, ArtSize * s, ArtSize * s);
            using (SolidBrush shadow = new SolidBrush(Color.FromArgb(64, 0, 0, 0)))
            {
                WidgetDraw.FillRound(g, new RectangleF(artRect.X, artRect.Y + 3f * s, artRect.Width, artRect.Height), 16f * s, shadow);
            }
            WidgetDraw.DrawCover(g, artwork, artRect, 16f * s, !playing);

            float textLeft = TextX * s;
            float textWidth = (RightEdge - TextX) * s;

            using (Font eyebrowFont = new Font("Segoe UI", 9.5f * s, FontStyle.Bold, GraphicsUnit.Pixel))
            using (Font timeFont = new Font("Segoe UI", 11f * s, FontStyle.Regular, GraphicsUnit.Pixel))
            using (Font titleFont = new Font("Segoe UI", 17f * s, FontStyle.Bold, GraphicsUnit.Pixel))
            using (Font artistFont = new Font("Segoe UI", 12.5f * s, FontStyle.Regular, GraphicsUnit.Pixel))
            {
                // Eyebrow with a small accent dot.
                using (SolidBrush dotBrush = new SolidBrush(playing ? accent : Color.FromArgb(92, 98, 122)))
                {
                    g.FillEllipse(dotBrush, textLeft, 14f * s, 6f * s, 6f * s);
                }
                WidgetDraw.DrawLabel(g, playing ? "NOW PLAYING" : "LILT", eyebrowFont, new Rectangle((int)(textLeft + 12f * s), (int)(9f * s), (int)(textWidth - 12f * s), (int)(16f * s)), playing ? soft : Color.FromArgb(140, 150, 170), TextFormatFlags.Left | TextFormatFlags.VerticalCenter);

                // Close button.
                if (hover == 3)
                {
                    using (SolidBrush hoverBrush = new SolidBrush(Color.FromArgb(30, 255, 255, 255)))
                    {
                        WidgetDraw.FillRound(g, new RectangleF(350f * s, 7f * s, 24f * s, 22f * s), 8f * s, hoverBrush);
                    }
                }
                using (Pen closePen = new Pen(hover == 3 ? Color.FromArgb(255, 246, 242) : Color.FromArgb(142, 150, 174), 1.5f * s))
                {
                    float cx = 362f * s;
                    float cy = 18f * s;
                    float r = 4.2f * s;
                    g.DrawLine(closePen, cx - r, cy - r, cx + r, cy + r);
                    g.DrawLine(closePen, cx + r, cy - r, cx - r, cy + r);
                }

                string shownTitle = playing && title.Length > 0 ? title : "Nothing playing";
                string shownArtist = playing && artist.Length > 0 ? artist : "Start a song in Spotify";
                WidgetDraw.DrawLabel(g, shownTitle, titleFont, new Rectangle((int)textLeft, (int)(26f * s), (int)textWidth, (int)(24f * s)), playing ? Color.FromArgb(248, 243, 236) : Color.FromArgb(170, 176, 195), TextFormatFlags.Left | TextFormatFlags.VerticalCenter);
                WidgetDraw.DrawLabel(g, shownArtist, artistFont, new Rectangle((int)textLeft, (int)(51f * s), (int)textWidth, (int)(16f * s)), Color.FromArgb(169, 175, 198), TextFormatFlags.Left | TextFormatFlags.VerticalCenter);

                // Transport controls centred in the text column, below the artist
                // line: a 34 px play/pause circle between 26 px skip buttons.
                RectangleF prevRect = new RectangleF(197f * s, 79f * s, 26f * s, 26f * s);
                DrawControlButton(g, prevRect, canPrevious && playing, 0, hover == 0, false, 0.5f);
                RectangleF playRect = new RectangleF(230f * s, 75f * s, 34f * s, 34f * s);
                DrawControlButton(g, playRect, canPlayPause && playing, isPlaying ? 2 : 1, hover == 1, true, 0.46f);
                RectangleF nextRect = new RectangleF(271f * s, 79f * s, 26f * s, 26f * s);
                DrawControlButton(g, nextRect, canNext && playing, 3, hover == 2, false, 0.5f);

                // Elapsed and total time sit either side of the progress bar.
                if (durationMs > 0)
                {
                    double current = CurrentPositionMs();
                    WidgetDraw.DrawLabel(g, WidgetDraw.FormatTime(current), timeFont, new Rectangle((int)textLeft, (int)(117f * s), (int)(36f * s), (int)(16f * s)), Color.FromArgb(156, 163, 186), TextFormatFlags.Left | TextFormatFlags.VerticalCenter);
                    WidgetDraw.DrawLabel(g, WidgetDraw.FormatTime(durationMs), timeFont, new Rectangle((int)((RightEdge - 36f) * s), (int)(117f * s), (int)(36f * s), (int)(16f * s)), Color.FromArgb(156, 163, 186), TextFormatFlags.Right | TextFormatFlags.VerticalCenter);
                }
            }

            // Progress line: full text-column width while idle, or between the
            // elapsed and total time labels. The fill always spans the exact
            // fraction of the track that has played.
            double position = CurrentPositionMs();
            bool hasDuration = durationMs > 0;
            float progressX = hasDuration ? 168f : TextX;
            float progressWidth = hasDuration ? 158f : (RightEdge - TextX);
            RectangleF track = new RectangleF(progressX * s, 123f * s, progressWidth * s, 4f * s);
            using (SolidBrush trackBrush = new SolidBrush(Color.FromArgb(30, 255, 255, 255)))
            {
                WidgetDraw.FillRound(g, track, 2f * s, trackBrush);
            }
            if (hasDuration && position > 0)
            {
                float ratio = (float)Math.Min(1.0, Math.Max(0.0, position / durationMs));
                if (ratio > 0.001f)
                {
                    float fillWidth = ratio >= 0.999f ? track.Width : Math.Max(4f * s, track.Width * ratio);
                    RectangleF fill = new RectangleF(track.X, track.Y, Math.Min(track.Width, fillWidth), track.Height);
                    using (LinearGradientBrush fillBrush = WidgetDraw.ThreeStop(new RectangleF(track.X, track.Y, Math.Max(1f, track.Width), Math.Max(1f, track.Height)), soft, accent, second, 0f))
                    {
                        WidgetDraw.FillRound(g, fill, 2f * s, fillBrush);
                    }
                }
            }
        }

        private void DrawControlButton(Graphics g, RectangleF rect, bool enabled, int iconKind, bool hovered, bool primary, float iconScale)
        {
            if (primary)
            {
                if (enabled)
                {
                    RectangleF circle = hovered ? Inflate(rect, 1.2f * scale) : rect;
                    using (LinearGradientBrush brush = WidgetDraw.ThreeStop(new RectangleF(circle.X, circle.Y, circle.Width, circle.Height), palette.Soft, palette.Accent, palette.Second, 45f))
                    {
                        g.FillEllipse(brush, circle);
                    }
                }
                else
                {
                    using (SolidBrush brush = new SolidBrush(Color.FromArgb(38, 255, 255, 255))) g.FillEllipse(brush, rect);
                }
                Color ink = enabled ? Color.FromArgb(25, 15, 36) : Color.FromArgb(106, 112, 138);
                float box = rect.Width * iconScale;
                RectangleF icon = new RectangleF(rect.X + (rect.Width - box) / 2f, rect.Y + (rect.Height - box) / 2f, box, box);
                WidgetDraw.DrawMediaIcon(g, icon, iconKind, ink);
                return;
            }
            if (hovered && enabled)
            {
                using (SolidBrush brush = new SolidBrush(Color.FromArgb(24, 255, 255, 255)))
                {
                    g.FillEllipse(brush, rect);
                }
            }
            Color glyph = enabled ? (hovered ? Color.FromArgb(255, 248, 243) : Color.FromArgb(216, 221, 238)) : Color.FromArgb(82, 88, 112);
            float iconBox = rect.Width * iconScale;
            RectangleF glyphRect = new RectangleF(rect.X + (rect.Width - iconBox) / 2f, rect.Y + (rect.Height - iconBox) / 2f, iconBox, iconBox);
            WidgetDraw.DrawMediaIcon(g, glyphRect, iconKind, glyph);
        }

        private static RectangleF Inflate(RectangleF rect, float amount)
        {
            return new RectangleF(rect.X - amount, rect.Y - amount, rect.Width + amount * 2f, rect.Height + amount * 2f);
        }

        public void UpdateSnapshot(HostSnapshot snapshot)
        {
            playing = snapshot.Playing;
            isPlaying = snapshot.IsPlaying;
            title = snapshot.Title ?? "";
            artist = snapshot.Artist ?? "";
            canPlayPause = snapshot.CanPlayPause;
            canNext = snapshot.CanNext;
            canPrevious = snapshot.CanPrevious;
            basePositionMs = snapshot.PositionMs;
            durationMs = snapshot.DurationMs;
            palette = AccentPalette.For(snapshot.Accent);
            anchorTick = Environment.TickCount;
            if (Visible && isPlaying)
            {
                if (!progressTimer.Enabled) progressTimer.Start();
            }
            else
            {
                progressTimer.Stop();
            }
            Point cursor = PointToClient(Cursor.Position);
            int hit = HitTest(cursor);
            if (hit != hover) hover = hit;
            Invalidate();
        }

        /// <summary>Takes ownership of the image when the URL still matches; returns false otherwise.</summary>
        public bool SetArtwork(string url, Image image)
        {
            if (!string.Equals(url, artworkUrl, StringComparison.Ordinal)) return false;
            ReplaceArtwork(image);
            return true;
        }

        /// <summary>Takes ownership of the new image and releases the previous one.</summary>
        public void SetArtworkUrl(string url, Image ownedImage)
        {
            artworkUrl = url ?? "";
            ReplaceArtwork(ownedImage);
        }

        private void ReplaceArtwork(Image image)
        {
            Image old = artwork;
            artwork = image;
            if (old != null && !ReferenceEquals(old, image))
            {
                try { old.Dispose(); } catch { }
            }
            Invalidate();
        }

        private double CurrentPositionMs()
        {
            double position = basePositionMs;
            if (isPlaying)
            {
                int elapsed = unchecked(Environment.TickCount - anchorTick);
                if (elapsed > 0) position += elapsed;
            }
            if (durationMs > 0) position = Math.Min(durationMs, Math.Max(0, position));
            else position = Math.Max(0, position);
            return position;
        }

        private int HitTest(Point clientPoint)
        {
            float lx = clientPoint.X / scale;
            float ly = clientPoint.Y / scale;
            if (new RectangleF(346f, 4f, 32f, 26f).Contains(lx, ly)) return 3;
            if (new RectangleF(191f, 73f, 34f, 38f).Contains(lx, ly)) return 0;
            if (new RectangleF(226f, 70f, 42f, 44f).Contains(lx, ly)) return 1;
            if (new RectangleF(269f, 73f, 34f, 38f).Contains(lx, ly)) return 2;
            return -1;
        }

        private bool IsActionEnabled(int hit)
        {
            if (!playing) return false;
            if (hit == 0) return canPrevious;
            if (hit == 1) return canPlayPause;
            if (hit == 2) return canNext;
            return true;
        }

        protected override void OnMouseMove(MouseEventArgs e)
        {
            base.OnMouseMove(e);
            if (dragging && (e.Button & MouseButtons.Left) == MouseButtons.Left)
            {
                Point cursor = Cursor.Position;
                if (!dragMoved)
                {
                    int dx = cursor.X - dragCursorStart.X;
                    int dy = cursor.Y - dragCursorStart.Y;
                    if (dx * dx + dy * dy < 9) return; // a click, not a drag yet
                    dragMoved = true;
                }
                Location = new Point(dragWindowStart.X + (cursor.X - dragCursorStart.X), dragWindowStart.Y + (cursor.Y - dragCursorStart.Y));
                return;
            }
            int hit = HitTest(e.Location);
            if (hit != hover)
            {
                hover = hit;
                Invalidate();
            }
            Cursor = hit >= 0 ? Cursors.Hand : Cursors.Default;
        }

        protected override void OnMouseLeave(EventArgs e)
        {
            base.OnMouseLeave(e);
            if (hover != -1 && !dragging)
            {
                hover = -1;
                Invalidate();
            }
        }

        protected override void OnMouseDown(MouseEventArgs e)
        {
            base.OnMouseDown(e);
            if (e.Button != MouseButtons.Left) return;
            int hit = HitTest(e.Location);
            if (hit == 3)
            {
                Dismiss();
                return;
            }
            if (hit >= 0)
            {
                if (!IsActionEnabled(hit)) return;
                if (onCommand == null) return;
                if (hit == 0) onCommand("previous");
                else if (hit == 1) onCommand("playPause");
                else if (hit == 2) onCommand("next");
                return;
            }
            // Anywhere outside the buttons: drag to move, or a plain click opens
            // the full dashboard (the decision is made on mouse-up).
            dragging = true;
            dragMoved = false;
            dragCursorStart = Cursor.Position;
            dragWindowStart = Location;
        }

        protected override void OnMouseUp(MouseEventArgs e)
        {
            base.OnMouseUp(e);
            if (!dragging)
            {
                dragging = false;
                return;
            }
            bool wasMoved = dragMoved;
            dragging = false;
            dragMoved = false;
            if (e.Button == MouseButtons.Left && !wasMoved)
            {
                if (onOpen != null) onOpen();
            }
        }

        protected override void OnVisibleChanged(EventArgs e)
        {
            base.OnVisibleChanged(e);
            if (!Visible) progressTimer.Stop();
        }

        private void Dismiss()
        {
            Hide();
            progressTimer.Stop();
            if (onDismiss != null) onDismiss();
        }

        public void PlaceBottomRight()
        {
            // Create the handle first so OnHandleCreated has applied DPI scaling
            // and the final client size before we measure the window.
            if (!IsHandleCreated) { IntPtr handle = Handle; }
            Rectangle area = Screen.PrimaryScreen.WorkingArea;
            int margin = (int)Math.Round(18 * scale);
            int x = area.Right - Width - margin;
            int y = area.Bottom - Height - margin;
            Rectangle bounds = Screen.FromPoint(new Point(area.Right - 2, area.Bottom - 2)).WorkingArea;
            if (bounds.Width > 0)
            {
                x = bounds.Right - Width - margin;
                y = bounds.Bottom - Height - margin;
                x = Math.Max(bounds.Left, x);
                y = Math.Max(bounds.Top, y);
            }
            Location = new Point(x, y);
        }

        public void AllowRealClose()
        {
            allowClose = true;
            progressTimer.Stop();
        }

        protected override void OnFormClosing(FormClosingEventArgs e)
        {
            if (!allowClose)
            {
                e.Cancel = true;
                Dismiss();
                return;
            }
            base.OnFormClosing(e);
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing)
            {
                try { progressTimer.Stop(); progressTimer.Dispose(); } catch { }
                if (artwork != null)
                {
                    try { artwork.Dispose(); } catch { }
                    artwork = null;
                }
            }
            base.Dispose(disposing);
        }
    }

    /// <summary>
    /// Bottom-right "now playing" notification with artwork, title and artist.
    /// It never takes focus and closes itself after a few seconds (or on click,
    /// which opens the main Lilt window).
    /// </summary>
    internal sealed class TrackToast : Form
    {
        [DllImport("dwmapi.dll")]
        private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attribute, ref int value, int size);

        private const int WmDpiChanged = 0x02E0;
        private const float LogicalWidth = 368f;
        private const float LogicalHeight = 96f;
        private const float LogicalRadius = 18f;
        private const float TextX = 100f;
        private const float RightEdge = 354f;

        private readonly Action onOpen;
        private readonly System.Windows.Forms.Timer closeTimer;
        private float scale = 1f;
        private bool useRegion = true;
        private AccentPalette palette = AccentPalette.For("coral");
        private string title = "";
        private string artist = "";
        private string artworkUrl = "";
        private Image artwork;
        private bool allowClose;

        public int Lift = 0;

        public TrackToast(Action onOpen)
        {
            this.onOpen = onOpen;
            Text = "Lilt - now playing";
            FormBorderStyle = FormBorderStyle.None;
            ShowInTaskbar = false;
            TopMost = true;
            StartPosition = FormStartPosition.Manual;
            BackColor = Color.FromArgb(13, 16, 30);
            DoubleBuffered = true;
            SetStyle(ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.UserPaint | ControlStyles.ResizeRedraw, true);
            AccessibleName = "Now playing";
            closeTimer = new System.Windows.Forms.Timer();
            closeTimer.Interval = 6000;
            closeTimer.Tick += delegate
            {
                closeTimer.Stop();
                Hide();
            };
        }

        protected override bool ShowWithoutActivation
        {
            get { return true; }
        }

        protected override CreateParams CreateParams
        {
            get
            {
                CreateParams cp = base.CreateParams;
                cp.ExStyle |= 0x08000000; // WS_EX_NOACTIVATE
                cp.ExStyle |= 0x00000080; // WS_EX_TOOLWINDOW
                return cp;
            }
        }

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            try
            {
                using (Graphics g = CreateGraphics()) scale = Math.Max(1f, g.DpiX / 96f);
            }
            catch { scale = 1f; }
            ClientSize = new Size((int)Math.Round(LogicalWidth * scale), (int)Math.Round(LogicalHeight * scale));
            useRegion = true;
            try
            {
                int preference = 2; // DWMWCP_ROUND
                if (DwmSetWindowAttribute(Handle, 33, ref preference, sizeof(int)) == 0) useRegion = false;
            }
            catch { useRegion = true; }
            if (useRegion) ApplyRegion();
            else ClearRegion();
        }

        private void ClearRegion()
        {
            try
            {
                Region old = Region;
                Region = null;
                if (old != null) old.Dispose();
            }
            catch { }
        }

        private void ApplyRegion()
        {
            try
            {
                using (GraphicsPath path = WidgetDraw.RoundRect(new RectangleF(0, 0, Width, Height), LogicalRadius * scale))
                {
                    Region old = Region;
                    Region = new Region(path);
                    if (old != null) old.Dispose();
                }
            }
            catch { }
        }

        protected override void WndProc(ref Message m)
        {
            if (m.Msg == WmDpiChanged)
            {
                int dpi = (int)(((long)m.WParam >> 16) & 0xFFFF);
                base.WndProc(ref m);
                scale = Math.Max(1f, (dpi > 0 ? dpi : 96) / 96f);
                ClientSize = new Size((int)Math.Round(LogicalWidth * scale), (int)Math.Round(LogicalHeight * scale));
                if (useRegion) ApplyRegion();
                else ClearRegion();
                if (Visible) PositionToast();
                Invalidate();
                return;
            }
            base.WndProc(ref m);
        }

        protected override void OnResize(EventArgs e)
        {
            base.OnResize(e);
            if (useRegion) ApplyRegion();
        }

        protected override void OnPaintBackground(PaintEventArgs e)
        {
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            Graphics g = e.Graphics;
            float s = scale;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.PixelOffsetMode = PixelOffsetMode.HighQuality;
            RectangleF full = new RectangleF(0, 0, LogicalWidth * s, LogicalHeight * s);
            Color accent = palette.Accent;
            Color soft = palette.Soft;
            Color second = palette.Second;

            // Same family as the mini-player: soft accent wash, no outline.
            using (LinearGradientBrush background = new LinearGradientBrush(new RectangleF(0, 0, full.Width, full.Height + 1f), Color.FromArgb(25, 29, 52), Color.FromArgb(12, 15, 28), 90f))
            {
                g.FillRectangle(background, full);
            }
            using (LinearGradientBrush tint = new LinearGradientBrush(new RectangleF(0, 0, full.Width, full.Height), AccentPalette.WithAlpha(accent, 70), AccentPalette.WithAlpha(soft, 0), 26f))
            {
                g.FillRectangle(tint, full);
            }

            // Cover art with a soft drop shadow.
            RectangleF artRect = new RectangleF(14f * s, 12f * s, 72f * s, 72f * s);
            using (SolidBrush shadow = new SolidBrush(Color.FromArgb(60, 0, 0, 0)))
            {
                WidgetDraw.FillRound(g, new RectangleF(artRect.X, artRect.Y + 2f * s, artRect.Width, artRect.Height), 14f * s, shadow);
            }
            WidgetDraw.DrawCover(g, artwork, artRect, 14f * s, false);

            float textLeft = TextX * s;
            float textWidth = (RightEdge - TextX) * s;
            using (Font eyebrowFont = new Font("Segoe UI", 9.5f * s, FontStyle.Bold, GraphicsUnit.Pixel))
            using (Font titleFont = new Font("Segoe UI", 16.5f * s, FontStyle.Bold, GraphicsUnit.Pixel))
            using (Font artistFont = new Font("Segoe UI", 12.25f * s, FontStyle.Regular, GraphicsUnit.Pixel))
            {
                using (SolidBrush dotBrush = new SolidBrush(accent))
                {
                    g.FillEllipse(dotBrush, textLeft, 15f * s, 6f * s, 6f * s);
                }
                WidgetDraw.DrawLabel(g, "NOW PLAYING", eyebrowFont, new Rectangle((int)(textLeft + 12f * s), (int)(10f * s), (int)(textWidth - 12f * s), (int)(16f * s)), soft, TextFormatFlags.Left | TextFormatFlags.VerticalCenter);
                WidgetDraw.DrawLabel(g, title, titleFont, new Rectangle((int)textLeft, (int)(28f * s), (int)textWidth, (int)(23f * s)), Color.FromArgb(248, 243, 236), TextFormatFlags.Left | TextFormatFlags.VerticalCenter);
                WidgetDraw.DrawLabel(g, artist, artistFont, new Rectangle((int)textLeft, (int)(52f * s), (int)textWidth, (int)(17f * s)), Color.FromArgb(169, 175, 198), TextFormatFlags.Left | TextFormatFlags.VerticalCenter);
            }

            // Rounded accent line along the bottom edge.
            RectangleF lineRect = new RectangleF(14f * s, (LogicalHeight - 7f) * s, full.Width - 28f * s, 2f * s);
            using (LinearGradientBrush lineBrush = WidgetDraw.ThreeStop(lineRect, soft, accent, second, 0f))
            {
                WidgetDraw.FillRound(g, lineRect, 1f * s, lineBrush);
            }
        }

        /// <summary>Takes ownership of the new image and releases the previous one.</summary>
        public void Present(string newTitle, string newArtist, string url, Image ownedImage, int lift, string accent)
        {
            title = newTitle ?? "";
            artist = newArtist ?? "";
            artworkUrl = url ?? "";
            ReplaceArtwork(ownedImage);
            palette = AccentPalette.For(accent);
            Lift = lift;
            closeTimer.Stop();
            closeTimer.Start();
            if (!Visible) Show();
            PositionToast();
            Invalidate();
        }

        /// <summary>Takes ownership of the image when the URL still matches; returns false otherwise.</summary>
        public bool SetArtwork(string url, Image image)
        {
            if (!string.Equals(url, artworkUrl, StringComparison.Ordinal)) return false;
            ReplaceArtwork(image);
            return true;
        }

        private void ReplaceArtwork(Image image)
        {
            Image old = artwork;
            artwork = image;
            if (old != null && !ReferenceEquals(old, image))
            {
                try { old.Dispose(); } catch { }
            }
            Invalidate();
        }

        public string ArtworkUrl { get { return artworkUrl; } }

        private void PositionToast()
        {
            Rectangle area = Screen.PrimaryScreen.WorkingArea;
            int margin = (int)Math.Round(16 * scale);
            int lift = Lift > 0 ? Lift + (int)Math.Round(10 * scale) : 0;
            Location = new Point(area.Right - Width - margin, area.Bottom - Height - margin - lift);
        }

        protected override void OnMouseUp(MouseEventArgs e)
        {
            base.OnMouseUp(e);
            closeTimer.Stop();
            Hide();
            if (e.Button == MouseButtons.Left && onOpen != null) onOpen();
        }

        protected override void OnMouseMove(MouseEventArgs e)
        {
            base.OnMouseMove(e);
            Cursor = Cursors.Hand;
        }

        public void AllowRealClose()
        {
            allowClose = true;
            closeTimer.Stop();
        }

        protected override void OnFormClosing(FormClosingEventArgs e)
        {
            if (!allowClose)
            {
                e.Cancel = true;
                Hide();
                return;
            }
            base.OnFormClosing(e);
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing)
            {
                try { closeTimer.Stop(); closeTimer.Dispose(); } catch { }
                if (artwork != null)
                {
                    try { artwork.Dispose(); } catch { }
                    artwork = null;
                }
            }
            base.Dispose(disposing);
        }
    }

    /// <summary>Registers the optional Ctrl+Alt+key system-wide shortcuts.</summary>
    internal sealed class HotkeyManager : NativeWindow, IDisposable
    {
        private const int WmHotkey = 0x0312;
        private const uint ModAlt = 0x0001;
        private const uint ModControl = 0x0002;
        private const uint ModNoRepeat = 0x4000;

        [DllImport("user32.dll", SetLastError = true)]
        private static extern bool RegisterHotKey(IntPtr hWnd, int id, uint fsModifiers, uint vk);

        [DllImport("user32.dll", SetLastError = true)]
        private static extern bool UnregisterHotKey(IntPtr hWnd, int id);

        private readonly Dictionary<int, string> actions = new Dictionary<int, string>();
        private Action<string> handler;
        private bool disposed;

        public HotkeyManager()
        {
            CreateParams cp = new CreateParams();
            cp.Caption = "LiltHotkeys";
            cp.X = 0;
            cp.Y = 0;
            cp.Width = 0;
            cp.Height = 0;
            cp.Style = 0;
            cp.ExStyle = 0;
            CreateHandle(cp);
        }

        /// <summary>Replace the registered shortcuts. Returns the labels that could not be registered.</summary>
        public string Configure(IDictionary<string, string> shortcuts, Action<string> onAction)
        {
            handler = onAction;
            UnregisterAll();
            if (disposed) return "";
            List<string> failed = new List<string>();
            string[] order = { "playPause", "next", "previous", "toggleWindow", "togglePresence" };
            int id = 1;
            foreach (string action in order)
            {
                string value;
                if (shortcuts == null || !shortcuts.TryGetValue(action, out value) || string.IsNullOrEmpty(value)) continue;
                uint vk = ParseVirtualKey(value);
                if (vk == 0)
                {
                    failed.Add(value);
                    continue;
                }
                if (!RegisterHotKey(Handle, id, ModControl | ModAlt | ModNoRepeat, vk))
                {
                    failed.Add(value);
                    continue;
                }
                actions[id] = action;
                id++;
            }
            return string.Join(", ", failed.ToArray());
        }

        protected override void WndProc(ref Message m)
        {
            if (m.Msg == WmHotkey)
            {
                string action;
                if (actions.TryGetValue(m.WParam.ToInt32(), out action) && handler != null)
                {
                    try { handler(action); } catch { }
                }
                return;
            }
            base.WndProc(ref m);
        }

        private void UnregisterAll()
        {
            if (Handle != IntPtr.Zero)
            {
                foreach (int id in actions.Keys)
                {
                    try { UnregisterHotKey(Handle, id); } catch { }
                }
            }
            actions.Clear();
        }

        private static uint ParseVirtualKey(string combo)
        {
            int index = combo.LastIndexOf('+');
            string key = index >= 0 ? combo.Substring(index + 1) : combo;
            if (key.Length == 1)
            {
                char c = char.ToUpperInvariant(key[0]);
                if ((c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9')) return (uint)c;
                return 0;
            }
            switch (key)
            {
                case "Space": return 0x20;
                case "Left": return 0x25;
                case "Up": return 0x26;
                case "Right": return 0x27;
                case "Down": return 0x28;
                case "F1": return 0x70;
                case "F2": return 0x71;
                case "F3": return 0x72;
                case "F4": return 0x73;
                case "F5": return 0x74;
                case "F6": return 0x75;
                case "F7": return 0x76;
                case "F8": return 0x77;
                case "F9": return 0x78;
                case "F10": return 0x79;
                case "F11": return 0x7A;
                case "F12": return 0x7B;
                default: return 0;
            }
        }

        public void Dispose()
        {
            if (disposed) return;
            disposed = true;
            UnregisterAll();
            try { if (Handle != IntPtr.Zero) DestroyHandle(); } catch { }
        }
    }
}
