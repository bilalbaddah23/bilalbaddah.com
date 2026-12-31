// Reads the width and height of a photo from its first bytes, so pages don't jump while photos load.
static class ImageSize
{
    public static (int Width, int Height) Read(string path)
    {
        try
        {
            using var f = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
            return Read(f);
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { return default; }
    }

    public static (int Width, int Height) Read(Stream f)
    {
        Span<byte> h = stackalloc byte[32];
        if (f.ReadAtLeast(h, 30, false) < 30) return default;
        if (h[0] == 0x89 && h[1] == 'P' && h[2] == 'N' && h[3] == 'G') return (Big(h[16..]) << 16 | Big(h[18..]), Big(h[20..]) << 16 | Big(h[22..]));
        if (h[0] == 'G' && h[1] == 'I' && h[2] == 'F') return (h[6] | h[7] << 8, h[8] | h[9] << 8);
        if (h[..4].SequenceEqual("RIFF"u8) && h[8..12].SequenceEqual("WEBP"u8))
            return h[12..16] switch
            {
                [.., (byte)'X'] => (1 + (h[24] | h[25] << 8 | h[26] << 16), 1 + (h[27] | h[28] << 8 | h[29] << 16)),
                [.., (byte)'L'] => (1 + ((h[21] | h[22] << 8) & 0x3fff), 1 + ((h[22] >> 6 | h[23] << 2 | h[24] << 10) & 0x3fff)),
                _ => ((h[26] | h[27] << 8) & 0x3fff, (h[28] | h[29] << 8) & 0x3fff),
            };
        return h[0] == 0xff && h[1] == 0xd8 ? Jpeg(f) : default;
    }

    static int Big(ReadOnlySpan<byte> b) => b[0] << 8 | b[1];

    static (int, int) Jpeg(Stream f)
    {
        var turned = false;
        Span<byte> head = stackalloc byte[4];
        for (f.Position = 2; f.ReadAtLeast(head, 4, false) == 4 && head[0] == 0xff;)
        {
            int kind = head[1], size = Big(head[2..]);
            var next = f.Position - 2 + size;
            if (kind == 0xe1 && size is > 16 and < 65000)
            {
                // Phone photos are often stored sideways, with a note to turn them.
                var exif = new byte[Math.Min(size - 2, 4096)];
                f.ReadAtLeast(exif, exif.Length, false);
                turned |= Turned(exif);
            }
            else if (kind is >= 0xc0 and <= 0xcf and not (0xc4 or 0xc8 or 0xcc))
            {
                Span<byte> frame = stackalloc byte[5];
                if (f.ReadAtLeast(frame, 5, false) < 5) return default;
                var (w, h) = (Big(frame[3..]), Big(frame[1..]));
                return turned ? (h, w) : (w, h);
            }
            f.Position = next;
        }
        return default;
    }

    static bool Turned(byte[] b)
    {
        if (b.Length < 20 || !b.AsSpan(0, 6).SequenceEqual("Exif\0\0"u8)) return false;
        var little = b[6] == 'I';
        int Short(int i) => i + 1 >= b.Length ? 0 : little ? b[i] | b[i + 1] << 8 : b[i] << 8 | b[i + 1];
        var start = 6 + Short(little ? 10 : 12);
        for (int i = 0, n = Short(start); i < n && i < 40; i++)
            if (Short(start + 2 + i * 12) == 0x0112) return Short(start + 2 + i * 12 + 8) is >= 5 and <= 8;
        return false;
    }
}
