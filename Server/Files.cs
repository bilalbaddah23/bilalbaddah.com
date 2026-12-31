using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Serialization;

static class Files
{
    // Readable files on disk (Arabic text stays Arabic). Never used for text inside a web page.
    public static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    {
        WriteIndented = true,
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
    };

    public static void WriteJson<T>(string path, T value) => Write(path, JsonSerializer.Serialize(value, Json));

    // Writes to a temporary file first, so a crash never leaves half a file behind.
    public static void Write(string path, string text)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        var temp = path + ".tmp";
        File.WriteAllText(temp, text);
        for (var attempt = 1; ; attempt++)
        {
            try { File.Move(temp, path, true); return; }
            // A virus scanner or backup tool can hold the file for a moment.
            catch (Exception e) when (e is IOException or UnauthorizedAccessException && attempt < 5) { Thread.Sleep(80 * attempt); }
        }
    }

    // How much room the disk of this folder still has.
    public const string Full = "The server disk is full. Delete old websites, then empty the Recycle Bin on the server.";
    public const long Reserve = 500_000_000;    // new shops and photos never use the last part: the lists and orders need it
    public static long Free(string path)
    {
        try { return new DriveInfo(Path.GetPathRoot(Path.GetFullPath(path))!).AvailableFreeSpace; }
        catch (Exception e) when (e is IOException or ArgumentException or UnauthorizedAccessException) { return long.MaxValue; }
    }

    public static bool TryDeleteFolder(string path)
    {
        try { if (Directory.Exists(path)) Directory.Delete(path, true); return true; }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { return false; }
    }
}
