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

    // Writes to a temporary file first, so a crash never leaves half a file behind.
    public static void WriteJson<T>(string path, T value)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        var temp = path + ".tmp";
        File.WriteAllText(temp, JsonSerializer.Serialize(value, Json));
        for (var attempt = 1; ; attempt++)
        {
            try { File.Move(temp, path, true); return; }
            // A virus scanner or backup tool can hold the file for a moment.
            catch (Exception e) when (e is IOException or UnauthorizedAccessException && attempt < 5) { Thread.Sleep(80 * attempt); }
        }
    }

    public static bool TryDeleteFolder(string path)
    {
        try { if (Directory.Exists(path)) Directory.Delete(path, true); return true; }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { return false; }
    }
}
