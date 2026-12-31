using System;
using System.Collections.Generic;
using System.Text;

namespace LiltDesktop
{
    internal static class ArtworkPolicyTests
    {
        private static int passed;

        private static void Check(bool condition, string name)
        {
            if (!condition) throw new Exception("FAILED: " + name);
            passed++;
        }

        private static void Throws(Action action, string name)
        {
            try
            {
                action();
            }
            catch (InvalidOperationException)
            {
                passed++;
                return;
            }
            throw new Exception("FAILED (no exception): " + name);
        }

        private static byte[] Png(int width, int height)
        {
            byte[] bytes = new byte[24];
            byte[] signature = new byte[] { 0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A };
            Array.Copy(signature, 0, bytes, 0, 8);
            bytes[8] = 0; bytes[9] = 0; bytes[10] = 0; bytes[11] = 13;
            bytes[12] = (byte)'I'; bytes[13] = (byte)'H'; bytes[14] = (byte)'D'; bytes[15] = (byte)'R';
            WriteInt32BigEndian(bytes, 16, width);
            WriteInt32BigEndian(bytes, 20, height);
            return bytes;
        }

        private static byte[] Gif(int width, int height)
        {
            byte[] bytes = new byte[10];
            byte[] header = Encoding.ASCII.GetBytes("GIF89a");
            Array.Copy(header, 0, bytes, 0, 6);
            bytes[6] = (byte)(width & 0xFF); bytes[7] = (byte)((width >> 8) & 0xFF);
            bytes[8] = (byte)(height & 0xFF); bytes[9] = (byte)((height >> 8) & 0xFF);
            return bytes;
        }

        private static byte[] Bmp(int headerSize, int width, int height)
        {
            byte[] bytes = new byte[26];
            bytes[0] = (byte)'B'; bytes[1] = (byte)'M';
            WriteInt32LittleEndian(bytes, 14, headerSize);
            if (headerSize == 12)
            {
                bytes[18] = (byte)(width & 0xFF); bytes[19] = (byte)((width >> 8) & 0xFF);
                bytes[20] = (byte)(height & 0xFF); bytes[21] = (byte)((height >> 8) & 0xFF);
            }
            else
            {
                WriteInt32LittleEndian(bytes, 18, width);
                WriteInt32LittleEndian(bytes, 22, height);
            }
            return bytes;
        }

        private static byte[] Jpeg(int width, int height)
        {
            List<byte> bytes = new List<byte>();
            bytes.Add(0xFF); bytes.Add(0xD8);
            // APP0 segment with 14 bytes of payload.
            bytes.Add(0xFF); bytes.Add(0xE0);
            bytes.Add(0); bytes.Add(16);
            for (int i = 0; i < 14; i++) bytes.Add(0);
            // SOF0: length 17 (2 length bytes + 15 payload bytes).
            bytes.Add(0xFF); bytes.Add(0xC0);
            bytes.Add(0); bytes.Add(17);
            bytes.Add(8);
            bytes.Add((byte)((height >> 8) & 0xFF)); bytes.Add((byte)(height & 0xFF));
            bytes.Add((byte)((width >> 8) & 0xFF)); bytes.Add((byte)(width & 0xFF));
            for (int i = 0; i < 10; i++) bytes.Add(0);
            return bytes.ToArray();
        }

        private static void WriteInt32BigEndian(byte[] bytes, int offset, int value)
        {
            bytes[offset] = (byte)((value >> 24) & 0xFF);
            bytes[offset + 1] = (byte)((value >> 16) & 0xFF);
            bytes[offset + 2] = (byte)((value >> 8) & 0xFF);
            bytes[offset + 3] = (byte)(value & 0xFF);
        }

        private static void WriteInt32LittleEndian(byte[] bytes, int offset, int value)
        {
            bytes[offset] = (byte)(value & 0xFF);
            bytes[offset + 1] = (byte)((value >> 8) & 0xFF);
            bytes[offset + 2] = (byte)((value >> 16) & 0xFF);
            bytes[offset + 3] = (byte)((value >> 24) & 0xFF);
        }

        private static void TestUrls()
        {
            Check(ArtworkPolicy.IsAllowedUrl("https://example.com/cover.jpg"), "https URL allowed");
            Check(ArtworkPolicy.IsAllowedUrl("HTTPS://example.com/cover.jpg"), "HTTPS scheme is case-insensitive");
            Check(!ArtworkPolicy.IsAllowedUrl("http://example.com/cover.jpg"), "http URL rejected");
            Check(!ArtworkPolicy.IsAllowedUrl("ftp://example.com/cover.jpg"), "ftp URL rejected");
            Check(!ArtworkPolicy.IsAllowedUrl(""), "empty URL rejected");
            Check(!ArtworkPolicy.IsAllowedUrl(null), "null URL rejected");
            string edge = "https://x/" + new string('a', 2038);
            Check(edge.Length == 2048 && ArtworkPolicy.IsAllowedUrl(edge), "2048-character URL allowed");
            Check(!ArtworkPolicy.IsAllowedUrl(edge + "a"), "2049-character URL rejected");
        }

        private static void TestDimensions()
        {
            ArtworkPolicy.EnsureDimensions(1, 1);
            ArtworkPolicy.EnsureDimensions(4096, 1);
            ArtworkPolicy.EnsureDimensions(4000, 4000);
            Throws(delegate { ArtworkPolicy.EnsureDimensions(4096, 4096); }, "16.7M pixel image rejected");
            Throws(delegate { ArtworkPolicy.EnsureDimensions(4097, 1); }, "width over 4096 rejected");
            Throws(delegate { ArtworkPolicy.EnsureDimensions(1, 4097); }, "height over 4096 rejected");
            Throws(delegate { ArtworkPolicy.EnsureDimensions(4001, 4000); }, "over 16M pixels rejected");
            Throws(delegate { ArtworkPolicy.EnsureDimensions(0, 10); }, "zero width rejected");
            Throws(delegate { ArtworkPolicy.EnsureDimensions(10, 0); }, "zero height rejected");
            Throws(delegate { ArtworkPolicy.EnsureDimensions(-10, 10); }, "negative width rejected");
        }

        private static void TestRedirects()
        {
            Check(ArtworkPolicy.ResolveRedirect("https://a.test/x/cover.jpg", "/next.jpg") == "https://a.test/next.jpg", "relative redirect stays on host");
            Check(ArtworkPolicy.ResolveRedirect("https://a.test/x/cover.jpg", "https://b.test/next.jpg") == "https://b.test/next.jpg", "absolute https redirect allowed");
            Check(ArtworkPolicy.ResolveRedirect("https://a.test/x/cover.jpg", "//b.test/next.jpg") == "https://b.test/next.jpg", "protocol-relative redirect stays https");
            Throws(delegate { ArtworkPolicy.ResolveRedirect("https://a.test/x", "http://b.test/x"); }, "http redirect rejected");
            Throws(delegate { ArtworkPolicy.ResolveRedirect("https://a.test/x", "ftp://b.test/x"); }, "ftp redirect rejected");
            Throws(delegate { ArtworkPolicy.ResolveRedirect("https://a.test/x", "javascript:alert(1)"); }, "javascript redirect rejected");
            Throws(delegate { ArtworkPolicy.ResolveRedirect("https://a.test/x", ""); }, "empty redirect rejected");
            Throws(delegate { ArtworkPolicy.ResolveRedirect("https://a.test/x", null); }, "null redirect rejected");
            Throws(delegate { ArtworkPolicy.ResolveRedirect("https://a.test/x", "https://b.test/" + new string('z', 2039)); }, "overlong redirect rejected");
        }

        private static void TestParsers()
        {
            int width;
            int height;

            Check(ArtworkPolicy.TryReadDimensions(Png(3000, 2000), out width, out height) && width == 3000 && height == 2000, "PNG header dimensions");
            Check(ArtworkPolicy.TryReadDimensions(Gif(800, 600), out width, out height) && width == 800 && height == 600, "GIF header dimensions");
            Check(ArtworkPolicy.TryReadDimensions(Bmp(40, 1920, -1080), out width, out height) && width == 1920 && height == 1080, "BMP top-down header dimensions");
            Check(ArtworkPolicy.TryReadDimensions(Bmp(12, 640, 480), out width, out height) && width == 640 && height == 480, "BMP core header dimensions");
            Check(ArtworkPolicy.TryReadDimensions(Jpeg(1200, 1500), out width, out height) && width == 1200 && height == 1500, "JPEG SOF0 header dimensions");

            Check(!ArtworkPolicy.TryReadDimensions(Encoding.ASCII.GetBytes("RIFFxxxxWEBP"), out width, out height), "unknown format falls back to GDI+");
            Check(!ArtworkPolicy.TryReadDimensions(new byte[] { 1, 2, 3 }, out width, out height), "short unknown data falls back");

            Throws(delegate { ArtworkPolicy.TryReadDimensions(new byte[] { 0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 1, 2 }, out width, out height); }, "truncated PNG header rejected");
            Throws(delegate { ArtworkPolicy.TryReadDimensions(new byte[] { 0xFF, 0xD8, 0xFF, 0xC0, 0, 1 }, out width, out height); }, "malformed JPEG header rejected");
            Throws(delegate { ArtworkPolicy.TryReadDimensions(new byte[] { (byte)'B', (byte)'M', 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0 }, out width, out height); }, "unsupported BMP header size rejected");

            byte[] hugePng = Png(9000, 9000);
            Throws(delegate
            {
                int w;
                int h;
                ArtworkPolicy.TryReadDimensions(hugePng, out w, out h);
                ArtworkPolicy.EnsureDimensions(w, h);
            }, "oversized PNG header rejected before decode");
        }

        private static void TestFailureCache()
        {
            long now = 1000;
            ArtworkFailureCache cache = new ArtworkFailureCache(3, TimeSpan.FromTicks(1000), delegate { return now; });
            cache.Remember("a"); cache.Remember("b"); cache.Remember("c");
            Check(cache.Count == 3 && cache.Contains("a") && cache.Contains("b") && cache.Contains("c"), "remembered URLs are found");
            cache.Remember("d");
            Check(cache.Count == 3 && !cache.Contains("a") && cache.Contains("b") && cache.Contains("c") && cache.Contains("d"), "oldest failure evicted at cap");

            now = 1500;
            cache.Remember("c");
            now = 2000;
            Check(!cache.Contains("b") && !cache.Contains("d") && cache.Contains("c"), "expired failures are forgotten while a refreshed one is kept");
            Check(cache.Count == 1, "expired failures leave the count");
            cache.Remember("b");
            Check(cache.Contains("b") && cache.Contains("c") && cache.Count == 2, "expired URL can be remembered again");
            now = 2600;
            Check(!cache.Contains("c") && cache.Contains("b"), "refreshing a failure extends its expiry");
            now = 3100;
            Check(!cache.Contains("b"), "fresh failure eventually expires");
            cache.Clear();
            Check(cache.Count == 0, "clear empties the failure cache");

            ArtworkFailureCache many = new ArtworkFailureCache(64, TimeSpan.FromMinutes(5), delegate { return now; });
            for (int i = 0; i < 200; i++) many.Remember("https://example.test/" + i.ToString());
            Check(many.Count == 64 && many.Contains("https://example.test/199"), "failure set never grows past 64");
            Check(!many.Contains("https://example.test/0"), "oldest failure dropped from a large set");
        }

        public static int Main()
        {
            try
            {
                TestUrls();
                TestDimensions();
                TestRedirects();
                TestParsers();
                TestFailureCache();
                Console.WriteLine("ArtworkPolicy tests passed: " + passed.ToString());
                return 0;
            }
            catch (Exception error)
            {
                Console.Error.WriteLine(error.Message);
                return 1;
            }
        }
    }
}
