using System.Collections.Concurrent;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;

// One shop in the dashboard: where it came from, which folder is live, and how far we are with the client.
// Repo is empty for a shop that was made in the dashboard.
sealed class Shop
{
    public required string Slug { get; init; }
    public required string Repo { get; set; }
    public string Path { get; set; } = "";
    public string? Commit { get; set; }
    public required string Folder { get; set; }
    public required ShopInfo Info { get; set; }
    public string Status { get; set; } = "new";
    public string? Notes { get; set; }
    public string? Message { get; set; }
    public DateTimeOffset Added { get; init; }
    public DateTimeOffset Updated { get; set; }
    public DateTimeOffset? Sent { get; set; }
    public DateTimeOffset? Again { get; set; }  // the second message, for a shop that didn't answer the first one

    public bool Real { get; set; }              // a client's real website: no demo notes, and Google may show it
    public bool Paused { get; set; }
    public DateOnly? Due { get; set; }          // when the client has to pay again
    public string? Domain { get; set; }         // the client's own domain, without www. Only for a real website
    public AdminAccount? Login { get; set; }    // the client's own sign-in, only for this shop
    public int Rev { get; set; }                // goes up with every change of the website
    public DateTimeOffset? Edited { get; set; } // the last change made in the editor
    public string? Other { get; set; }          // a second folder with another version of the whole website

    [JsonIgnore] public bool Editable => Info.Kind == "data";
    [JsonIgnore] public DateTimeOffset Changed => Edited > Updated ? Edited.Value : Updated;
}

// A shop the way visitors get it. Data is empty for a shop with its own ready-made pages.
sealed record LiveShop(Shop Shop, string Root, ShopData? Data, string Variables, string Json, string Version)
{
    public string Slug => Shop.Slug;
}

// The list of shops (App_Data/shops.json) and the folders they are served from.
sealed partial class ShopCatalog
{
    public static readonly string[] Statuses = ["new", "sent", "replied", "interested", "paid", "no"];
    static readonly Regex slug = new(@"\A[a-z0-9]+(-[a-z0-9]+)*\z");
    static readonly HashSet<string> reserved = ["admin", "api", "assets", "app", "bin", "health", "login", "logout", "shop", "shops", "static", "www", "well-known"];
    public static bool GoodName(string name) => name.Length is >= 2 and <= 60 && slug.IsMatch(name) && !reserved.Contains(name);

    sealed class Book
    {
        public string? Message { get; set; }                            // the owner's own text for the first message
        public string? Again { get; set; }                              // ... and for shops that didn't answer
        public List<Shop> Shops { get; set; } = [];
        public Dictionary<string, List<string>> Deleted { get; set; } = [];
        public Dictionary<string, string> Fetched { get; set; } = [];    // repository -> what GitHub calls the version we have
    }

    readonly Lock gate = new();
    readonly ConcurrentDictionary<string, LiveShop> live = new();
    readonly ILogger log;
    readonly string file, backups;
    readonly Book book;
    public string Root { get; }

    public ShopCatalog(string dataDir, string shopsDir, ILogger<ShopCatalog> log)
    {
        this.log = log;
        file = Path.Combine(dataDir, "shops.json");
        backups = Path.Combine(dataDir, "backups");
        Root = shopsDir;
        book = Load();
        foreach (var shop in book.Shops)
            try { live[shop.Slug] = Open(shop); }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException or InvalidDataException) { log.LogError(e, "Cannot open shop {Slug}", shop.Slug); }
        CleanUp();
    }

    Book Load()
    {
        foreach (var path in new[] { file }.Concat(Directory.Exists(backups) ? Directory.GetFiles(backups, "shops-*.json").OrderDescending() : []))
            try { return JsonSerializer.Deserialize<Book>(File.ReadAllText(path), Files.Json) ?? new(); }
            catch (Exception e) when (e is FileNotFoundException or DirectoryNotFoundException) { }
            catch (JsonException e)
            {
                log.LogError(e, "{Path} is damaged", path);
                if (path == file) File.Copy(file, file + ".damaged", true);
            }
        return new();
    }

    void Save()
    {
        // The first change of every day keeps a copy of the list as it was before.
        var copy = Path.Combine(backups, $"shops-{DateTime.UtcNow:yyyyMMdd}.json");
        if (File.Exists(file) && !File.Exists(copy))
        {
            Directory.CreateDirectory(backups);
            File.Copy(file, copy);
            foreach (var old in Directory.GetFiles(backups, "shops-*.json").OrderDescending().Skip(30)) File.Delete(old);
        }
        Files.WriteJson(file, book);
    }

    LiveShop Open(Shop shop)
    {
        var root = Path.Combine(Root, shop.Folder);
        var version = shop.Folder[(shop.Folder.LastIndexOf('.') + 1)..];
        if (shop.Info.Kind == "pages")
        {
            if (!File.Exists(Path.Combine(root, "index.html"))) throw new FileNotFoundException("index.html is missing", root);
            return new(shop, root, null, "", "", version);
        }
        return Open(shop, root, ShopReader.Read(root));
    }

    static LiveShop Open(Shop shop, string root, ShopFile file)
    {
        var data = file.Data.Public();
        return new(shop, root, data, file.Variables, JsonSerializer.Serialize(data, ShopJson.Page), shop.Folder[(shop.Folder.LastIndexOf('.') + 1)..]);
    }

    public LiveShop? Live(string name) => live.GetValueOrDefault(name);
    public LiveShop? ByHost(string host)
    {
        if (host.StartsWith("www.", StringComparison.OrdinalIgnoreCase)) host = host[4..];
        foreach (var shop in live.Values) if (shop.Shop.Domain is { } own && own.Equals(host, StringComparison.OrdinalIgnoreCase)) return shop;
        return null;
    }
    // The files can also be deleted by hand while the website runs, so this looks at the disk.
    public bool Broken(string name) => !live.TryGetValue(name, out var shop) || !File.Exists(Path.Combine(shop.Root, shop.Data is null ? "index.html" : "shop.json"));

    public (string? First, string? Again) Messages { get { lock (gate) return (book.Message, book.Again); } }
    public void SetMessages(string? first, string? again) { lock (gate) { (book.Message, book.Again) = (first, again); Save(); } }

    // A copy, so the list can be sent to the browser while an import adds shops.
    public List<Shop> All() { lock (gate) return [.. book.Shops]; }
    public Shop? Find(string name) { lock (gate) return book.Shops.Find(s => s.Slug == name); }
    public List<string> Repos() { lock (gate) return [.. book.Shops.Select(s => s.Repo).Where(r => r.Length > 0).Distinct()]; }
    public string? Fetched(string repo) { lock (gate) return book.Fetched.GetValueOrDefault(repo); }
    public void SetFetched(string repo, string? version)
    {
        lock (gate)
        {
            if (book.Fetched.GetValueOrDefault(repo) == version) return;
            if (version is null) book.Fetched.Remove(repo); else book.Fetched[repo] = version;
            Save();
        }
    }
    public bool WasDeleted(string repo, string name) { lock (gate) return book.Deleted.TryGetValue(repo, out var d) && d.Contains(name); }

    public bool Change(string name, Action<Shop> change)
    {
        lock (gate)
        {
            if (book.Shops.Find(s => s.Slug == name) is not { } shop) return false;
            change(shop);
            Save();
            return true;
        }
    }

    // Makes a new folder live. The client's status, notes and message stay as they are. The folder from before is
    // kept when it holds changes from the editor, so they can be brought back.
    public bool Put(string name, string repo, string path, string? commit, string folder, ShopInfo info)
    {
        string? old;
        List<string?> gone = [];
        lock (gate)
        {
            var known = book.Shops.Find(s => s.Slug == name);
            old = known?.Folder;
            var shop = known ?? new Shop { Slug = name, Repo = repo, Folder = folder, Info = info, Added = DateTimeOffset.UtcNow };
            if (known?.Edited is not null) { gone.Add(shop.Other); shop.Other = old; } else gone.Add(old);
            (shop.Repo, shop.Path, shop.Commit, shop.Folder, shop.Info, shop.Updated) = (repo, path, commit, folder, info, DateTimeOffset.UtcNow);
            (shop.Edited, shop.Rev) = (null, shop.Rev + 1);
            live[name] = Open(shop);
            if (known is null) book.Shops.Add(shop);
            if (book.Deleted.TryGetValue(repo, out var deleted) && deleted.Remove(name) && deleted.Count == 0) book.Deleted.Remove(repo);
            Save();
        }
        foreach (var other in gone) if (other is not null && other != folder) Files.TryDeleteFolder(Path.Combine(Root, other));
        return old is null;
    }

    // A real website is only deleted on purpose, and after a backup (see Api.cs).
    public int Delete(IReadOnlyCollection<string> names, bool real = false)
    {
        List<Shop> gone;
        lock (gate)
        {
            gone = book.Shops.FindAll(s => names.Contains(s.Slug) && s.Real == real);
            foreach (var shop in gone)
            {
                live.TryRemove(shop.Slug, out _);
                book.Shops.Remove(shop);
                if (shop.Repo.Length == 0) continue;
                if (!book.Deleted.TryGetValue(shop.Repo, out var list)) book.Deleted[shop.Repo] = list = [];
                if (!list.Contains(shop.Slug)) list.Add(shop.Slug);
            }
            Save();
        }
        // A folder that is still being read by a visitor is removed by the next clean-up.
        foreach (var folder in gone.SelectMany(s => new[] { s.Folder, s.Other }).OfType<string>()) Files.TryDeleteFolder(Path.Combine(Root, folder));
        log.LogInformation("Deleted {Count} shops: {Names}", gone.Count, string.Join(", ", gone.Select(s => s.Slug)));
        return gone.Count;
    }

    // Removes older versions, half-finished downloads and leftovers. Only folders this app names itself are touched.
    public void CleanUp()
    {
        if (!Directory.Exists(Root)) return;
        HashSet<string> used;
        lock (gate) used = [.. book.Shops.Select(s => s.Folder), .. book.Shops.Select(s => s.Other).OfType<string>()];
        foreach (var folder in Directory.GetDirectories(Root))
        {
            var name = Path.GetFileName(folder);
            if (Regex.IsMatch(name, @"^[a-z0-9-]+\.\d{14}$") && !used.Contains(name)) Files.TryDeleteFolder(folder);
        }
        foreach (var temp in Directory.GetFiles(Root, "download-*.zip"))
            try { File.Delete(temp); } catch (Exception e) when (e is IOException or UnauthorizedAccessException) { }
    }
}
