using System.Text.Json;

// The dashboard's side of deleting old websites: it shows the helper's list and leaves requests for it.
sealed class OldSites(string folder)
{
    readonly string stateFile = Path.Combine(folder, "status", "state.json");
    readonly string requests = Path.Combine(folder, "requests");

    ServerState? State()
    {
        for (var attempt = 1; ; attempt++)
            try { return JsonSerializer.Deserialize<ServerState>(File.ReadAllText(stateFile), Files.Json); }
            catch (Exception e) when (e is FileNotFoundException or DirectoryNotFoundException or JsonException) { return null; }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException)
            {
                // The helper can be replacing the file at this very moment.
                if (attempt == 5) return null;
                Thread.Sleep(60 * attempt);
            }
    }

    public object Read()
    {
        var state = State();
        var waiting = Directory.Exists(requests) ? Directory.GetFiles(requests, "*.json").Length : 0;
        return new
        {
            ready = state is not null,
            // The helper touches its file every minute, also when it has nothing to do.
            asleep = state is not null && state.Busy is null && DateTime.UtcNow - File.GetLastWriteTimeUtc(stateFile) > TimeSpan.FromMinutes(5),
            waiting = waiting > 0, busy = state?.Busy, sites = state?.Sites ?? [], extras = state?.Extras ?? [], results = state?.Results ?? [],
        };
    }

    public string? Ask(string[]? names)
    {
        if (names is not { Length: > 0 }) return "Choose at least one website.";
        if (State() is not { } state) return "The server helper isn't installed yet. Run the install script on the server first.";
        var known = state.Sites.Where(s => s.Keep is null).Select(s => s.Name).Concat(state.Extras.Select(e => e.Name)).ToHashSet();
        if (names.FirstOrDefault(n => !known.Contains(n)) is { } unknown) return $"{unknown} can't be deleted. Refresh the page.";
        var file = Path.Combine(requests, Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(requests);
        File.WriteAllText(file + ".tmp", JsonSerializer.Serialize(new { names }, Files.Json));
        File.Move(file + ".tmp", file + ".json");
        return null;
    }
}
