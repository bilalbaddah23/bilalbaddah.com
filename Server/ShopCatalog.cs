using System.Collections.Concurrent;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;
using System.Text.Unicode;

// One shop in the dashboard: where it came from, which folder is live, and how far we are with the client.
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
}

// A shop the way visitors get it.
sealed record LiveShop(string Slug, string Root, ShopData? Data, string Variables, string Json, string Version);

// The list of shops (App_Data/shops.json) and the folders they are served from.
sealed class ShopCatalog
{
    public static readonly string[] Statuses = ["new", "sent", "replied", "interested", "paid", "no"];
    static readonly Regex slug = new("^[a-z0-9]+(-[a-z0-9]+)*$");
    static readonly HashSet<string> reserved = ["admin", "api", "assets", "app", "bin", "login", "logout", "shop", "shops", "static", "www", "well-known"];
    public static bool GoodName(string name) => name.Length is >= 2 and <= 60 && slug.IsMatch(name) && !reserved.Contains(name);

    // Shop pages carry their data inside the HTML, so everything that could end a script block is escaped.
    static readonly JsonSerializerOptions page = new(JsonSerializerDefaults.Web)
    {
        Encoder = JavaScriptEncoder.Create(UnicodeRanges.All), DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
    };

    sealed class Book
    {
        public string? Message { get; set; }
        public List<Shop> Shops { get; set; } = [];
        public Dictionary<string, List<string>> Deleted { get; set; } = [];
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
            return new(shop.Slug, root, null, "", "", version);
        }
        var (data, variables, _) = ShopReader.Read(root);
        return new(shop.Slug, root, data, variables, JsonSerializer.Serialize(data, page), version);
    }

    public LiveShop? Live(string name) => live.GetValueOrDefault(name);
    public bool Broken(string name) => !live.ContainsKey(name);

    public string? Message { get { lock (gate) return book.Message; } }
    public void SetMessage(string? text) { lock (gate) { book.Message = text; Save(); } }

    // A copy, so the list can be sent to the browser while an import adds shops.
    public List<Shop> All() { lock (gate) return [.. book.Shops]; }
    public Shop? Find(string name) { lock (gate) return book.Shops.Find(s => s.Slug == name); }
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

    // Makes a freshly downloaded folder live. The client's status, notes and message stay as they are.
    public bool Put(string name, string repo, string path, string? commit, string folder, ShopInfo info)
    {
        Shop shop;
        string? old;
        lock (gate)
        {
            var known = book.Shops.Find(s => s.Slug == name);
            old = known?.Folder;
            shop = known ?? new Shop { Slug = name, Repo = repo, Folder = folder, Info = info, Added = DateTimeOffset.UtcNow };
            (shop.Repo, shop.Path, shop.Commit, shop.Folder, shop.Info, shop.Updated) = (repo, path, commit, folder, info, DateTimeOffset.UtcNow);
            live[name] = Open(shop);
            if (known is null) book.Shops.Add(shop);
            if (book.Deleted.TryGetValue(repo, out var deleted) && deleted.Remove(name) && deleted.Count == 0) book.Deleted.Remove(repo);
            Save();
        }
        if (old is not null && old != folder) Files.TryDeleteFolder(Path.Combine(Root, old));
        return old is null;
    }

    public int Delete(IReadOnlyCollection<string> names)
    {
        List<Shop> gone;
        lock (gate)
        {
            gone = book.Shops.FindAll(s => names.Contains(s.Slug));
            foreach (var shop in gone)
            {
                live.TryRemove(shop.Slug, out _);
                book.Shops.Remove(shop);
                if (!book.Deleted.TryGetValue(shop.Repo, out var list)) book.Deleted[shop.Repo] = list = [];
                if (!list.Contains(shop.Slug)) list.Add(shop.Slug);
            }
            Save();
        }
        // A folder that is still being read by a visitor is removed by the next clean-up.
        foreach (var shop in gone) Files.TryDeleteFolder(Path.Combine(Root, shop.Folder));
        log.LogInformation("Deleted {Count} shops: {Names}", gone.Count, string.Join(", ", gone.Select(s => s.Slug)));
        return gone.Count;
    }

    // Removes older versions, half-finished downloads and leftovers. Only folders this app names itself are touched.
    public void CleanUp()
    {
        if (!Directory.Exists(Root)) return;
        HashSet<string> used;
        lock (gate) used = [.. book.Shops.Select(s => s.Folder)];
        foreach (var folder in Directory.GetDirectories(Root))
        {
            var name = Path.GetFileName(folder);
            if (Regex.IsMatch(name, @"^[a-z0-9-]+\.\d{14}$") && !used.Contains(name)) Files.TryDeleteFolder(folder);
        }
        foreach (var temp in Directory.GetFiles(Root, "download-*.zip"))
            try { File.Delete(temp); } catch (Exception e) when (e is IOException or UnauthorizedAccessException) { }
    }
}
