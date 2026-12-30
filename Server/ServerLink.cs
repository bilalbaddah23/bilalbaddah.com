using System.Text.Json;

// The folder this website shares with the server helper: it reads what the helper found (status/state.json) and
// leaves requests for it (requests/*.json). See ServerHelper.cs.
sealed class ServerLink(string folder)
{
    readonly string stateFile = Path.Combine(folder, "status", "state.json");
    readonly string requests = Path.Combine(folder, "requests");
    (DateTime Time, ServerState? State) known;

    public ServerState? State()
    {
        var time = File.GetLastWriteTimeUtc(stateFile);
        if (known.State is not null && known.Time == time) return known.State;
        for (var attempt = 1; ; attempt++)
            try
            {
                var state = JsonSerializer.Deserialize<ServerState>(File.ReadAllText(stateFile), Files.Json);
                known = (time, state);
                return state;
            }
            catch (Exception e) when (e is FileNotFoundException or DirectoryNotFoundException or JsonException) { return null; }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException)
            {
                // The helper can be replacing the file at this very moment.
                if (attempt == 5) return null;
                Thread.Sleep(60 * attempt);
            }
    }

    public bool Waiting => Directory.Exists(requests) && Directory.EnumerateFiles(requests, "*.json").Any();
    // The helper touches its file every minute, also when it has nothing to do.
    public bool Asleep(ServerState state) => state.Busy is null && state.Connecting is null && DateTime.UtcNow - File.GetLastWriteTimeUtc(stateFile) > TimeSpan.FromMinutes(5);

    public void Send(ServerRequest request)
    {
        var file = Path.Combine(requests, Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(requests);
        File.WriteAllText(file + ".tmp", JsonSerializer.Serialize(request, Files.Json));
        File.Move(file + ".tmp", file + ".json");
    }
}

// The dashboard's side of deleting old websites.
sealed class OldSites(ServerLink server)
{
    public object Read()
    {
        var state = server.State();
        return new
        {
            ready = state is not null, asleep = state is not null && server.Asleep(state),
            waiting = server.Waiting, busy = state?.Busy, sites = state?.Sites ?? [], extras = state?.Extras ?? [], results = state?.Results ?? [],
        };
    }

    public string? Ask(string[]? names)
    {
        if (names is not { Length: > 0 }) return "Choose at least one website.";
        if (server.State() is not { } state) return "The server helper isn't installed yet. Run the install script on the server first.";
        var known = state.Sites.Where(s => s.Keep is null).Select(s => s.Name).Concat(state.Extras.Select(e => e.Name)).ToHashSet();
        if (names.FirstOrDefault(n => !known.Contains(n)) is { } unknown) return $"{unknown} can't be deleted. Refresh the page.";
        server.Send(new() { Names = names });
        return null;
    }
}
