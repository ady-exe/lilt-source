using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Globalization;
using System.IO;
using System.Net;
using System.Runtime.InteropServices;
using System.Text;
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
                    // triangle + bar
                    float triW = w * 0.36f;
                    float triH = h * 0.44f;
                    PointF[] tri;
                    float barX;
                    if (kind == 0)
                    {
                        tri = new PointF[] {
                            new PointF(cx - triW * 0.95f, cy),
                            new PointF(cx + triW * 0.15f, cy - triH / 2f),
                            new PointF(cx + triW * 0.15f, cy + triH / 2f) };
                        barX = cx - triW * 0.72f - w * 0.1f;
                    }
                    else
                    {
                        tri = new PointF[] {
                            new PointF(cx + triW * 0.95f, cy),
                            new PointF(cx - triW * 0.15f, cy - triH / 2f),
                            new PointF(cx - triW * 0.15f, cy + triH / 2f) };
                        barX = cx + triW * 0.72f - w * 0.02f;
                    }
                    g.FillPolygon(brush, tri);
                    g.FillRectangle(brush, barX, cy - triH / 2f, w * 0.11f, triH);
                }
                else if (kind == 1)
                {
                    float triW = w * 0.40f;
                    float triH = h * 0.46f;
                    PointF[] tri = new PointF[] {
                        new PointF(cx - triW * 0.42f, cy - triH / 2f),
                        new PointF(cx - triW * 0.42f, cy + triH / 2f),
                        new PointF(cx + triW * 0.62f, cy) };
                    g.FillPolygon(brush, tri);
                }
                else
                {
                    float barW = w * 0.14f;
                    float barH = h * 0.44f;
                    float gap = w * 0.08f;
                    g.FillRectangle(brush, cx - gap / 2f - barW, cy - barH / 2f, barW, barH);
                    g.FillRectangle(brush, cx + gap / 2f, cy - barH / 2f, barW, barH);
                }
            }
        }
    }

    /// <summary>Downloads cover art once per URL and keeps a few small square copies in memory.</summary>
    internal sealed class ArtworkLoader : IDisposable
    {
        private const int ArtSize = 192;
        private const int MaxEntries = 8;
        private readonly Control dispatcher;
        private readonly object gate = new object();
        private readonly Dictionary<string, Bitmap> cache = new Dictionary<string, Bitmap>(StringComparer.Ordinal);
        private readonly Dictionary<string, List<Action<Bitmap>>> waiting = new Dictionary<string, List<Action<Bitmap>>>(StringComparer.Ordinal);
        private readonly HashSet<string> failed = new HashSet<string>(StringComparer.Ordinal);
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

        public Bitmap Cached(string url)
        {
            if (string.IsNullOrEmpty(url)) return null;
            lock (gate)
            {
                Bitmap bitmap;
                return cache.TryGetValue(url, out bitmap) ? bitmap : null;
            }
        }

        public void Request(string url, Action<Bitmap> callback)
        {
            if (callback == null || disposed) return;
            if (string.IsNullOrEmpty(url) || url.Length > 2048 || !url.StartsWith("https://", StringComparison.OrdinalIgnoreCase))
            {
                Deliver(callback, null);
                return;
            }
            Bitmap cached = null;
            bool knownBad = false;
            lock (gate)
            {
                if (disposed) return;
                if (cache.TryGetValue(url, out cached))
                {
                    // deliver below, outside the lock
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
            Deliver(callback, knownBad ? null : cached);
        }

        private void Deliver(Action<Bitmap> callback, Bitmap bitmap)
        {
            if (disposed) return;
            try
            {
                if (dispatcher.IsHandleCreated && !dispatcher.IsDisposed)
                {
                    dispatcher.BeginInvoke((Action)delegate { if (!disposed) callback(bitmap); });
                }
            }
            catch { }
        }

        private void Load(string url)
        {
            Bitmap scaled = null;
            try
            {
                HttpWebRequest request = (HttpWebRequest)WebRequest.Create(url);
                request.Method = "GET";
                request.Proxy = null;
                request.KeepAlive = false;
                request.Timeout = 5000;
                request.ReadWriteTimeout = 5000;
                request.AllowAutoRedirect = true;
                request.AutomaticDecompression = DecompressionMethods.GZip | DecompressionMethods.Deflate;
                request.UserAgent = "Lilt/" + HostInfo.Version + " (https://github.com/ady-exe/lilt)";
                using (HttpWebResponse response = (HttpWebResponse)request.GetResponse())
                using (Stream stream = response.GetResponseStream())
                using (MemoryStream memory = new MemoryStream())
                {
                    if (response.ContentLength > 6 * 1024 * 1024) throw new InvalidOperationException("Cover art is too large.");
                    byte[] buffer = new byte[16384];
                    int read;
                    int total = 0;
                    while ((read = stream.Read(buffer, 0, buffer.Length)) > 0)
                    {
                        total += read;
                        if (total > 6 * 1024 * 1024) throw new InvalidOperationException("Cover art is too large.");
                        memory.Write(buffer, 0, read);
                    }
                    memory.Position = 0;
                    using (Image source = Image.FromStream(memory))
                    {
                        scaled = ScaleCover(source);
                    }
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
                    failed.Add(url);
                }
                else
                {
                    if (!cache.ContainsKey(url) && cache.Count >= MaxEntries)
                    {
                        string oldest = null;
                        foreach (string key in cache.Keys) { oldest = key; break; }
                        if (oldest != null) cache.Remove(oldest);
                    }
                    cache[url] = scaled;
                }
                waiting.TryGetValue(url, out callbacks);
                waiting.Remove(url);
            }
            if (callbacks != null)
            {
                for (int i = 0; i < callbacks.Count; i++) Deliver(callbacks[i], scaled);
            }
        }

        private static Bitmap ScaleCover(Image source)
        {
            Bitmap target = new Bitmap(ArtSize, ArtSize, PixelFormat.Format32bppPArgb);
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

        private const float LogicalWidth = 328f;
        private const float LogicalHeight = 104f;
        private const float LogicalRadius = 18f;
        private readonly Action<string> onCommand;
        private readonly Action onOpen;
        private readonly Action onDismiss;
        private readonly System.Windows.Forms.Timer progressTimer;
        private float scale = 1f;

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
            BackColor = Color.FromArgb(13, 16, 30);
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
            try
            {
                int preference = 2; // DWMWCP_ROUND
                DwmSetWindowAttribute(Handle, 33, ref preference, sizeof(int));
            }
            catch { }
            ApplyRegion();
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

        protected override void OnResize(EventArgs e)
        {
            base.OnResize(e);
            ApplyRegion();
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
            using (LinearGradientBrush background = new LinearGradientBrush(new RectangleF(0, 0, full.Width, full.Height + 1f), Color.FromArgb(24, 28, 50), Color.FromArgb(11, 14, 27), 90f))
            {
                g.FillRectangle(background, full);
            }
            // soft top-left tint
            using (LinearGradientBrush tint = new LinearGradientBrush(new RectangleF(0, 0, full.Width, full.Height), Color.FromArgb(34, 255, 160, 130), Color.FromArgb(0, 255, 160, 130), 0f))
            {
                g.FillRectangle(tint, full);
            }
            WidgetDraw.StrokeRound(g, new RectangleF(0.5f, 0.5f, full.Width - 1f, full.Height - 1f), LogicalRadius * s, Color.FromArgb(30, 255, 255, 255), 1f);

            RectangleF artRect = new RectangleF(12f * s, 12f * s, 80f * s, 80f * s);
            WidgetDraw.DrawCover(g, artwork, artRect, 14f * s, !playing);

            using (Font eyebrowFont = new Font("Segoe UI", 9.5f * s, FontStyle.Bold, GraphicsUnit.Pixel))
            using (Font timeFont = new Font("Segoe UI", 10f * s, FontStyle.Regular, GraphicsUnit.Pixel))
            using (Font titleFont = new Font("Segoe UI", 15.5f * s, FontStyle.Bold, GraphicsUnit.Pixel))
            using (Font artistFont = new Font("Segoe UI", 12f * s, FontStyle.Regular, GraphicsUnit.Pixel))
            {
                Color accent = Color.FromArgb(255, 179, 138);
                WidgetDraw.DrawLabel(g, playing ? "NOW PLAYING" : "LILT", eyebrowFont, new Rectangle((int)(104 * s), (int)(9 * s), (int)(150 * s), (int)(14 * s)), playing ? accent : Color.FromArgb(140, 150, 170), TextFormatFlags.Left | TextFormatFlags.VerticalCenter);

                string timeText;
                if (durationMs > 0) timeText = WidgetDraw.FormatTime(CurrentPositionMs()) + " / " + WidgetDraw.FormatTime(durationMs);
                else timeText = "";
                WidgetDraw.DrawLabel(g, timeText, timeFont, new Rectangle((int)(205 * s), (int)(9 * s), (int)(88 * s), (int)(14 * s)), Color.FromArgb(150, 157, 180), TextFormatFlags.Right | TextFormatFlags.VerticalCenter);

                string shownTitle = playing && title.Length > 0 ? title : "Nothing playing";
                string shownArtist = playing && artist.Length > 0 ? artist : "Start a song in Spotify";
                WidgetDraw.DrawLabel(g, shownTitle, titleFont, new Rectangle((int)(104 * s), (int)(25 * s), (int)(214 * s), (int)(22 * s)), playing ? Color.FromArgb(247, 242, 234) : Color.FromArgb(170, 176, 195), TextFormatFlags.Left | TextFormatFlags.VerticalCenter);
                WidgetDraw.DrawLabel(g, shownArtist, artistFont, new Rectangle((int)(104 * s), (int)(47 * s), (int)(202 * s), (int)(17 * s)), Color.FromArgb(169, 174, 196), TextFormatFlags.Left | TextFormatFlags.VerticalCenter);

                // close button
                RectangleF closeRect = new RectangleF(292f * s, 5f * s, 28f * s, 22f * s);
                if (hover == 3)
                {
                    using (SolidBrush hoverBrush = new SolidBrush(Color.FromArgb(30, 255, 255, 255))) WidgetDraw.FillRound(g, closeRect, 8f * s, hoverBrush);
                }
                using (Pen closePen = new Pen(hover == 3 ? Color.FromArgb(255, 240, 236) : Color.FromArgb(130, 140, 165), 1.5f * s))
                {
                    float cx = closeRect.X + closeRect.Width / 2f;
                    float cy = closeRect.Y + closeRect.Height / 2f;
                    float r = 4.2f * s;
                    g.DrawLine(closePen, cx - r, cy - r, cx + r, cy + r);
                    g.DrawLine(closePen, cx + r, cy - r, cx - r, cy + r);
                }

                // transport controls
                float controlY = 64f * s;
                // previous
                RectangleF prevRect = new RectangleF(103f * s, controlY + 3f * s, 28f * s, 28f * s);
                DrawControlButton(g, prevRect, canPrevious && playing, 0, hover == 0, false, accent);
                // play / pause
                RectangleF playRect = new RectangleF(133f * s, controlY - 1f * s, 36f * s, 36f * s);
                DrawControlButton(g, playRect, canPlayPause && playing, isPlaying ? 2 : 1, hover == 1, true, accent);
                // next
                RectangleF nextRect = new RectangleF(171f * s, controlY + 3f * s, 28f * s, 28f * s);
                DrawControlButton(g, nextRect, canNext && playing, 3, hover == 2, false, accent);
            }

            // progress line
            RectangleF track = new RectangleF(12f * s, 96f * s, 304f * s, 4f * s);
            using (SolidBrush trackBrush = new SolidBrush(Color.FromArgb(28, 255, 255, 255)))
            {
                WidgetDraw.FillRound(g, track, 2f * s, trackBrush);
            }
            double current = CurrentPositionMs();
            if (durationMs > 0 && current > 0)
            {
                float ratio = (float)Math.Min(1.0, Math.Max(0.0, current / durationMs));
                if (ratio > 0.001f)
                {
                    RectangleF fill = new RectangleF(track.X, track.Y, Math.Max(4f * s, track.Width * ratio), track.Height);
                    using (LinearGradientBrush fillBrush = new LinearGradientBrush(new RectangleF(track.X, track.Y, Math.Max(1f, track.Width), Math.Max(1f, track.Height)), Color.FromArgb(255, 179, 138), Color.FromArgb(255, 122, 138), 0f))
                    {
                        WidgetDraw.FillRound(g, fill, 2f * s, fillBrush);
                    }
                }
            }
        }

        private void DrawControlButton(Graphics g, RectangleF rect, bool enabled, int iconKind, bool hovered, bool primary, Color accent)
        {
            if (primary)
            {
                if (enabled)
                {
                    RectangleF circle = hovered ? Inflate(rect, 1f * scale) : rect;
                    using (LinearGradientBrush brush = new LinearGradientBrush(new RectangleF(rect.X, rect.Y, rect.Width, rect.Height + 1f), Color.FromArgb(255, 192, 150), Color.FromArgb(255, 122, 138), 90f))
                    {
                        g.FillEllipse(brush, circle);
                    }
                }
                else
                {
                    using (SolidBrush brush = new SolidBrush(Color.FromArgb(36, 255, 255, 255))) g.FillEllipse(brush, rect);
                }
                Color ink = enabled ? Color.FromArgb(27, 16, 38) : Color.FromArgb(105, 110, 135);
                RectangleF icon = new RectangleF(rect.X + rect.Width * 0.28f, rect.Y + rect.Height * 0.27f, rect.Width * 0.46f, rect.Height * 0.46f);
                WidgetDraw.DrawMediaIcon(g, icon, iconKind, ink);
                return;
            }
            if (hovered && enabled)
            {
                using (SolidBrush brush = new SolidBrush(Color.FromArgb(26, 255, 255, 255)))
                {
                    g.FillEllipse(brush, rect);
                }
            }
            Color glyph = enabled ? (hovered ? Color.FromArgb(255, 246, 240) : Color.FromArgb(214, 219, 236)) : Color.FromArgb(84, 90, 114);
            RectangleF glyphBox = new RectangleF(rect.X + rect.Width * 0.24f, rect.Y + rect.Height * 0.24f, rect.Width * 0.52f, rect.Height * 0.52f);
            WidgetDraw.DrawMediaIcon(g, glyphBox, iconKind, glyph);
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

        public void SetArtwork(string url, Image image)
        {
            if (!string.Equals(url, artworkUrl, StringComparison.Ordinal)) return;
            artwork = image;
            Invalidate();
        }

        public void SetArtworkUrl(string url, Image cached)
        {
            artworkUrl = url ?? "";
            artwork = cached;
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
            if (new RectangleF(288f, 2f, 38f, 28f).Contains(lx, ly)) return 3;
            if (new RectangleF(99f, 60f, 34f, 38f).Contains(lx, ly)) return 0;
            if (new RectangleF(129f, 56f, 44f, 44f).Contains(lx, ly)) return 1;
            if (new RectangleF(167f, 60f, 34f, 38f).Contains(lx, ly)) return 2;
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
            Rectangle area = Screen.PrimaryScreen.WorkingArea;
            int margin = (int)Math.Round(18 * scale);
            int x = area.Right - Width - margin;
            int y = area.Bottom - Height - margin;
            Rectangle bounds = Screen.FromPoint(new Point(area.Right - 2, area.Bottom - 2)).WorkingArea;
            if (bounds.Width > 0)
            {
                x = bounds.Right - Width - margin;
                y = bounds.Bottom - Height - margin;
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

        private const float LogicalWidth = 336f;
        private const float LogicalHeight = 86f;
        private const float LogicalRadius = 16f;

        private readonly Action onOpen;
        private readonly System.Windows.Forms.Timer closeTimer;
        private float scale = 1f;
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
            try
            {
                int preference = 2;
                DwmSetWindowAttribute(Handle, 33, ref preference, sizeof(int));
            }
            catch { }
            ApplyRegion();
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

        protected override void OnResize(EventArgs e)
        {
            base.OnResize(e);
            ApplyRegion();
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
            using (LinearGradientBrush background = new LinearGradientBrush(new RectangleF(0, 0, full.Width, full.Height + 1f), Color.FromArgb(26, 30, 54), Color.FromArgb(12, 15, 28), 90f))
            {
                g.FillRectangle(background, full);
            }
            using (LinearGradientBrush tint = new LinearGradientBrush(new RectangleF(0, 0, full.Width, full.Height), Color.FromArgb(30, 255, 160, 130), Color.FromArgb(0, 255, 160, 130), 0f))
            {
                g.FillRectangle(tint, full);
            }
            WidgetDraw.StrokeRound(g, new RectangleF(0.5f, 0.5f, full.Width - 1f, full.Height - 1f), LogicalRadius * s, Color.FromArgb(34, 255, 255, 255), 1f);

            RectangleF artRect = new RectangleF(12f * s, 13f * s, 60f * s, 60f * s);
            WidgetDraw.DrawCover(g, artwork, artRect, 11f * s, false);

            using (Font eyebrowFont = new Font("Segoe UI", 9.5f * s, FontStyle.Bold, GraphicsUnit.Pixel))
            using (Font titleFont = new Font("Segoe UI", 14.5f * s, FontStyle.Bold, GraphicsUnit.Pixel))
            using (Font artistFont = new Font("Segoe UI", 12f * s, FontStyle.Regular, GraphicsUnit.Pixel))
            {
                WidgetDraw.DrawLabel(g, "NOW PLAYING", eyebrowFont, new Rectangle((int)(86 * s), (int)(10 * s), (int)(236 * s), (int)(14 * s)), Color.FromArgb(255, 179, 138), TextFormatFlags.Left | TextFormatFlags.VerticalCenter);
                WidgetDraw.DrawLabel(g, title, titleFont, new Rectangle((int)(86 * s), (int)(26 * s), (int)(238 * s), (int)(22 * s)), Color.FromArgb(247, 242, 234), TextFormatFlags.Left | TextFormatFlags.VerticalCenter);
                WidgetDraw.DrawLabel(g, artist, artistFont, new Rectangle((int)(86 * s), (int)(48 * s), (int)(236 * s), (int)(18 * s)), Color.FromArgb(169, 174, 196), TextFormatFlags.Left | TextFormatFlags.VerticalCenter);
            }

            // accent line along the bottom edge
            using (LinearGradientBrush lineBrush = new LinearGradientBrush(new RectangleF(0, 0, full.Width, 6f), Color.FromArgb(255, 179, 138), Color.FromArgb(167, 139, 250), 0f))
            {
                g.FillRectangle(lineBrush, 14f * s, (LogicalHeight - 4f) * s, full.Width - 28f * s, 2f * s);
            }
        }

        public void Present(string newTitle, string newArtist, string url, Image cached, int lift)
        {
            title = newTitle ?? "";
            artist = newArtist ?? "";
            artworkUrl = url ?? "";
            artwork = cached;
            Lift = lift;
            closeTimer.Stop();
            closeTimer.Start();
            if (!Visible) Show();
            PositionToast();
            Invalidate();
        }

        public void SetArtwork(string url, Image image)
        {
            if (!string.Equals(url, artworkUrl, StringComparison.Ordinal)) return;
            artwork = image;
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
