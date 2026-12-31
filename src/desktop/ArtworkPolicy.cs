using System;
using System.Collections.Generic;

namespace LiltDesktop
{
    /// <summary>
    /// Pure validation and failure tracking for cover art. Kept separate from
    /// ArtworkLoader so the limits and parsers can be tested without a window.
    /// </summary>
    internal static class ArtworkPolicy
    {
        public const int MaxArtworkBytes = 6 * 1024 * 1024;
        public const int MaxArtworkDimension = 4096;
        public const long MaxArtworkPixels = 16L * 1000 * 1000;
        public const int MaxRedirects = 3;
        public const int MaxUrlLength = 2048;
        public const int MaxFailedEntries = 64;
        public static readonly TimeSpan FailedUrlTtl = TimeSpan.FromMinutes(5);

        public static bool IsAllowedUrl(string url)
        {
            return !string.IsNullOrEmpty(url)
                && url.Length <= MaxUrlLength
                && url.StartsWith("https://", StringComparison.OrdinalIgnoreCase);
        }

        public static void EnsureDimensions(int width, int height)
        {
            if (width <= 0 || height <= 0
                || width > MaxArtworkDimension || height > MaxArtworkDimension
                || (long)width * height > MaxArtworkPixels)
            {
                throw new InvalidOperationException("Cover art dimensions are too large.");
            }
        }

        public static string ResolveRedirect(string current, string location)
        {
            if (string.IsNullOrEmpty(location)) throw new InvalidOperationException("Cover art redirect has no destination.");
            Uri currentUri;
            Uri next;
            if (!Uri.TryCreate(current, UriKind.Absolute, out currentUri)
                || !Uri.TryCreate(currentUri, location, out next)
                || !next.IsAbsoluteUri
                || !string.Equals(next.Scheme, Uri.UriSchemeHttps, StringComparison.OrdinalIgnoreCase))
            {
                throw new InvalidOperationException("Cover art redirect must stay on HTTPS.");
            }
            string target = next.AbsoluteUri;
            if (target.Length > MaxUrlLength) throw new InvalidOperationException("Cover art URL is too long.");
            return target;
        }

        /// <summary>
        /// Reads dimensions from PNG, GIF, BMP and JPEG headers before GDI+ decodes
        /// the image. Returns false for formats without a header parser (the loader
        /// still checks dimensions after Image.FromStream as a fallback). A
        /// recognised but malformed header throws so it is handled as a failure.
        /// </summary>
        public static bool TryReadDimensions(byte[] bytes, out int width, out int height)
        {
            width = 0;
            height = 0;
            if (bytes == null || bytes.Length < 4) return false;

            if (IsPng(bytes))
            {
                if (bytes.Length < 24 || bytes[12] != (byte)'I' || bytes[13] != (byte)'H'
                    || bytes[14] != (byte)'D' || bytes[15] != (byte)'R')
                {
                    throw new InvalidOperationException("Cover art header is invalid.");
                }
                width = ReadInt32BigEndian(bytes, 16);
                height = ReadInt32BigEndian(bytes, 20);
                if (width < 0 || height < 0) throw new InvalidOperationException("Cover art header is invalid.");
                return true;
            }

            if (IsGif(bytes))
            {
                if (bytes.Length < 10) throw new InvalidOperationException("Cover art header is invalid.");
                width = bytes[6] | (bytes[7] << 8);
                height = bytes[8] | (bytes[9] << 8);
                return true;
            }

            if (bytes[0] == (byte)'B' && bytes[1] == (byte)'M')
            {
                if (bytes.Length < 26) throw new InvalidOperationException("Cover art header is invalid.");
                long headerSize = ReadUInt32LittleEndian(bytes, 14);
                if (headerSize == 12)
                {
                    width = bytes[18] | (bytes[19] << 8);
                    height = bytes[20] | (bytes[21] << 8);
                }
                else if (headerSize >= 40)
                {
                    long rawWidth = ReadInt32LittleEndian(bytes, 18);
                    long rawHeight = ReadInt32LittleEndian(bytes, 22);
                    if (rawWidth <= 0 || rawWidth > int.MaxValue || rawHeight == 0
                        || rawHeight == int.MinValue || Math.Abs(rawHeight) > int.MaxValue)
                    {
                        throw new InvalidOperationException("Cover art header is invalid.");
                    }
                    width = (int)rawWidth;
                    height = (int)Math.Abs(rawHeight);
                }
                else
                {
                    throw new InvalidOperationException("Cover art header is invalid.");
                }
                return true;
            }

            if (bytes[0] == 0xFF && bytes[1] == 0xD8)
            {
                bool found;
                width = ReadJpegDimensions(bytes, out height, out found);
                if (!found) throw new InvalidOperationException("Cover art header is invalid.");
                return true;
            }

            return false;
        }

        private static bool IsPng(byte[] bytes)
        {
            return bytes.Length >= 8
                && bytes[0] == 0x89 && bytes[1] == 0x50 && bytes[2] == 0x4E && bytes[3] == 0x47
                && bytes[4] == 0x0D && bytes[5] == 0x0A && bytes[6] == 0x1A && bytes[7] == 0x0A;
        }

        private static bool IsGif(byte[] bytes)
        {
            if (bytes.Length < 6) return false;
            return bytes[0] == (byte)'G' && bytes[1] == (byte)'I' && bytes[2] == (byte)'F'
                && bytes[3] == (byte)'8' && (bytes[4] == (byte)'7' || bytes[4] == (byte)'9')
                && bytes[5] == (byte)'a';
        }

        private static int ReadJpegDimensions(byte[] bytes, out int height, out bool found)
        {
            height = 0;
            found = false;
            int pos = 2;
            while (pos + 1 < bytes.Length)
            {
                if (bytes[pos] != 0xFF) throw new InvalidOperationException("Cover art header is invalid.");
                while (pos < bytes.Length && bytes[pos] == 0xFF) pos++;
                if (pos >= bytes.Length) break;
                int marker = bytes[pos];
                pos++;
                if (marker == 0xD8 || marker == 0x01 || (marker >= 0xD0 && marker <= 0xD7)) continue;
                if (marker == 0xD9 || marker == 0xDA) break;
                if (marker == 0x00 || pos + 2 > bytes.Length) throw new InvalidOperationException("Cover art header is invalid.");
                int segmentLength = (bytes[pos] << 8) | bytes[pos + 1];
                if (segmentLength < 2 || pos + segmentLength > bytes.Length)
                {
                    throw new InvalidOperationException("Cover art header is invalid.");
                }
                bool startOfFrame = (marker >= 0xC0 && marker <= 0xC3)
                    || (marker >= 0xC5 && marker <= 0xC7)
                    || (marker >= 0xC9 && marker <= 0xCB)
                    || (marker >= 0xCD && marker <= 0xCF);
                if (startOfFrame)
                {
                    if (segmentLength < 7) throw new InvalidOperationException("Cover art header is invalid.");
                    height = (bytes[pos + 3] << 8) | bytes[pos + 4];
                    int width = (bytes[pos + 5] << 8) | bytes[pos + 6];
                    found = true;
                    return width;
                }
                pos += segmentLength;
            }
            return 0;
        }

        private static int ReadInt32BigEndian(byte[] bytes, int offset)
        {
            long value = ((long)bytes[offset] << 24) | ((long)bytes[offset + 1] << 16)
                | ((long)bytes[offset + 2] << 8) | bytes[offset + 3];
            return value > int.MaxValue ? -1 : (int)value;
        }

        private static long ReadUInt32LittleEndian(byte[] bytes, int offset)
        {
            return (long)bytes[offset] | ((long)bytes[offset + 1] << 8)
                | ((long)bytes[offset + 2] << 16) | ((long)bytes[offset + 3] << 24);
        }

        private static int ReadInt32LittleEndian(byte[] bytes, int offset)
        {
            return bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16) | (bytes[offset + 3] << 24);
        }
    }

    /// <summary>Bounded FIFO set of failed artwork URLs with a short expiry.</summary>
    internal sealed class ArtworkFailureCache
    {
        private sealed class Entry
        {
            public string Url;
            public long ExpiresAt;
        }

        private readonly Dictionary<string, Entry> entries = new Dictionary<string, Entry>(StringComparer.Ordinal);
        private readonly Queue<Entry> order = new Queue<Entry>();
        private readonly int maxEntries;
        private readonly long ttlTicks;
        private readonly Func<long> clock;

        public ArtworkFailureCache(int maxEntries, TimeSpan ttl, Func<long> clock)
        {
            this.maxEntries = Math.Max(1, maxEntries);
            this.ttlTicks = Math.Max(1L, ttl.Ticks);
            this.clock = clock;
        }

        public int Count { get { return entries.Count; } }

        public bool Contains(string url)
        {
            if (string.IsNullOrEmpty(url)) return false;
            Entry entry;
            if (!entries.TryGetValue(url, out entry)) return false;
            if (entry.ExpiresAt > clock()) return true;
            entries.Remove(url);
            return false;
        }

        public void Remember(string url)
        {
            if (string.IsNullOrEmpty(url)) return;
            long now = clock();
            Entry existing;
            if (entries.TryGetValue(url, out existing))
            {
                existing.ExpiresAt = now + ttlTicks;
                return;
            }
            while (order.Count > 0 && order.Peek().ExpiresAt <= now)
            {
                Entry expired = order.Dequeue();
                Entry current;
                if (entries.TryGetValue(expired.Url, out current) && ReferenceEquals(current, expired))
                {
                    entries.Remove(expired.Url);
                }
            }
            while (entries.Count >= maxEntries && order.Count > 0)
            {
                Entry oldest = order.Dequeue();
                Entry current;
                if (entries.TryGetValue(oldest.Url, out current) && ReferenceEquals(current, oldest))
                {
                    entries.Remove(oldest.Url);
                }
            }
            Entry entry = new Entry();
            entry.Url = url;
            entry.ExpiresAt = now + ttlTicks;
            entries[url] = entry;
            order.Enqueue(entry);
        }

        public void Clear()
        {
            entries.Clear();
            order.Clear();
        }
    }
}
