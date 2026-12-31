using System.Collections.Concurrent;
using System.IO.Compression;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.RegularExpressions;

// A copy of every real website, made once a day and kept for 30 days: products, texts, photos, orders and settings.
// Demos have none. The copies of a deleted website stay for 90 days, so it can be brought back.
//   backups/<address>.<when it was added>/20270105080000.json   one copy, without the photos
//   backups/<address>.<when it was added>/files/                every photo once, named after what is in it
sealed class Backups(string root, ShopCatalog shops, Orders orders, ILogger<Backups> log)
{
    sealed record Copy(Shop Shop, JsonElement Site, Order[] Orders, Dictionary<string, string> Photos);
    sealed record PhotoNames(Dictionary<string, string> Photos);
    public sealed record Deleted(string Key, string Name, DateTimeOffset At, DateTimeOffset Until);

    static readonly TimeSpan kept = TimeSpan.FromDays(30), keptAfterDelete = TimeSpan.FromDays(90);
    readonly Lock gate = new();
    readonly ConcurrentDictionary<string, (string Why, int Times)> failed = new();
    readonly ConcurrentDictionary<string, string> names = new();

    // A deleted website and a later one with the same address each have their own folder.
    static string Key(Shop shop) => $"{shop.Slug}.{shop.Added.UtcDateTime:yyyyMMddHHmmss}";
    static DateTimeOffset? Time(string file) => DateTimeOffset.TryParseExact(Path.GetFileNameWithoutExtension(file), "yyyyMMddHHmmss", null, System.Globalization.DateTimeStyles.AssumeUniversal, out var time) ? time : null;
    // The newest one first.
    List<string> CopiesIn(string key) => Path.Combine(root, key) is var folder && Directory.Exists(folder)
        ? [.. Directory.GetFiles(folder, "*.json").Where(f => Time(f) is not null).OrderDescending(StringComparer.Ordinal)] : [];

    public List<ShopCatalog.Version> Of(Shop shop) => [.. CopiesIn(Key(shop)).Select(f => new ShopCatalog.Version(Path.GetFileNameWithoutExtension(f), Time(f)!.Value))];
    public DateTimeOffset? Last(Shop shop) => CopiesIn(Key(shop)) is [var newest, ..] ? Time(newest) : null;
    // One bad try can be a file that was in use for a moment, so this only answers after the third one.
    public string? Problem(Shop shop) => failed.TryGetValue(shop.Slug, out var bad) && bad.Times > 2 ? bad.Why : null;

    // ---- Making one ----
    public void Make(string slug)
    {
        lock (gate)
        {
            var live = shops.Live(slug) ?? throw new FileNotFoundException("The files of this website are missing.");
            if (Files.Free(root) < 300_000_000) throw new IOException(Files.Full);
            var folder = Path.Combine(root, Key(live.Shop));
            var files = Directory.CreateDirectory(Path.Combine(folder, "files")).FullName;
            var file = ShopReader.Read(live.Root);
            var photos = new Dictionary<string, string>();
            foreach (var photo in new[] { file.Data.Logo, file.Data.Hero }.Concat(file.Data.Products.SelectMany(p => p.Photos)).OfType<Photo>().Select(p => p.Src).Distinct())
            {
                var from = new FileInfo(Path.Combine(live.Root, photo));
                using (var content = from.OpenRead()) photos[photo] = Convert.ToHexString(SHA256.HashData(content))[..32].ToLowerInvariant() + from.Extension.ToLowerInvariant();
                var to = new FileInfo(Path.Combine(files, photos[photo]));
                if (to.Exists && to.Length == from.Length) continue;
                from.CopyTo(to.FullName + ".tmp", true);
                File.Move(to.FullName + ".tmp", to.FullName, true);
            }
            using var site = JsonDocument.Parse(ShopJson.Text(file.Data, file.Research));
            var time = DateTime.UtcNow;
            string NameOf(DateTime t) => Path.Combine(folder, $"{t:yyyyMMddHHmmss}.json");
            while (File.Exists(NameOf(time))) time = time.AddSeconds(1);
            Files.WriteJson(NameOf(time), new Copy(live.Shop, site.RootElement, orders.All(slug), photos));
            failed.TryRemove(slug, out _);
            // The new copy is there. When cleaning up fails, it is tried again the next time.
            try { Tidy(Key(live.Shop)); }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException or JsonException) { log.LogWarning(e, "Cannot remove older backups of {Slug}", slug); }
        }
    }

    // All copies of today, the last one of every day before that, and only the photos they need.
    void Tidy(string key)
    {
        var all = CopiesIn(key);
        var keep = all.Where(f => DateTimeOffset.UtcNow - Time(f) < kept).GroupBy(f => Visits.Day(Time(f)!.Value)).SelectMany((day, i) => day.Take(i == 0 ? 20 : 1)).Union(all.Take(1)).ToHashSet();
        foreach (var old in all.Where(f => !keep.Contains(f))) File.Delete(old);
        var used = keep.SelectMany(f => JsonSerializer.Deserialize<PhotoNames>(File.ReadAllText(f), Files.Json)!.Photos.Values).ToHashSet();
        foreach (var photo in Directory.GetFiles(Path.Combine(root, key, "files")).Where(f => !used.Contains(Path.GetFileName(f)))) File.Delete(photo);
    }

    // Called every minute: a real website without a copy of today gets one, and what is too old goes away.
    public void Daily()
    {
        var all = shops.All();
        var today = Visits.Day(DateTimeOffset.UtcNow);
        foreach (var gone in failed.Keys.Where(slug => all.Find(s => s.Slug == slug) is not { Real: true })) failed.TryRemove(gone, out _);
        foreach (var shop in all.Where(s => s.Real))
            try { if (Last(shop) is not { } last || Visits.Day(last) != today) Make(shop.Slug); }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException or InvalidDataException or JsonException)
            {
                var times = failed.GetValueOrDefault(shop.Slug).Times + 1;
                if (times == 1) log.LogError(e, "Cannot back up {Slug}", shop.Slug);
                failed[shop.Slug] = (e is UnauthorizedAccessException ? "The site can't write its files. Run the install script again to fix the permissions." : e.Message, times);
            }
        try
        {
            var now = all.Where(s => s.Real).Select(Key).ToHashSet();
            foreach (var key in Keys().Where(k => !now.Contains(k)))
                if (CopiesIn(key) is not [var newest, ..] || DateTimeOffset.UtcNow - Time(newest) > keptAfterDelete) Files.TryDeleteFolder(Path.Combine(root, key));
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { log.LogWarning(e, "Cannot remove the backups of deleted websites"); }
    }

    IEnumerable<string> Keys() => Directory.Exists(root) ? Directory.GetDirectories(root).Select(d => Path.GetFileName(d)).Where(d => Regex.IsMatch(d, @"\A[a-z0-9-]+\.\d{14}\z")) : [];

    // ---- Bringing one back ----
    // Without an id the newest one. Orders that came later stay, and so does the version of now.
    public string? BringBack(string key, string? id = null)
    {
        lock (gate)
        {
            if (!Keys().Contains(key) || CopiesIn(key).Find(f => id is null || Path.GetFileNameWithoutExtension(f) == id) is not { } file) return "This backup no longer exists. Refresh the page.";
            var copy = JsonSerializer.Deserialize<Copy>(File.ReadAllText(file), Files.Json)!;
            var slug = copy.Shop.Slug;
            if (shops.Find(slug) is { } now)
            {
                if (Key(now) != key) return $"{now.Info.Name} has the address {slug} now. Delete that one first.";
                if (!shops.Broken(slug)) Make(slug);
            }
            var folder = shops.NewFolder(slug);
            var target = Path.Combine(shops.Root, folder);
            try
            {
                foreach (var (name, stored) in copy.Photos)
                {
                    var to = Path.Combine(target, name);
                    Directory.CreateDirectory(Path.GetDirectoryName(to)!);
                    if (Path.Combine(root, key, "files", stored) is var from && File.Exists(from)) File.Copy(from, to);
                }
                Files.Write(Path.Combine(target, "shop.json"), ShopJson.Text(ShopReader.Read(copy.Site, target).Data, copy.Site.TryGetProperty("research", out var research) ? research.GetRawText() : null));
                shops.BringBack(copy.Shop, folder, ShopReader.Read(target).Info);
            }
            catch { Files.TryDeleteFolder(target); throw; }
            orders.Change(slug, all =>
            {
                all.AddRange(copy.Orders.Where(o => !all.Exists(x => x.Code == o.Code && x.At == o.At)));
                all.Sort((a, b) => b.At.CompareTo(a.At));
            });
            log.LogInformation("{Slug} is brought back from {File}", slug, Path.GetFileName(file));
            return null;
        }
    }
    public string? BringBack(Shop shop, string id) => BringBack(Key(shop), id);

    // ---- Deleted websites ----
    public List<Deleted> Gone()
    {
        var now = shops.All().Select(Key).ToHashSet();
        var gone = new List<Deleted>();
        foreach (var key in Keys().Where(k => !now.Contains(k)))
            if (CopiesIn(key) is [var newest, ..]) gone.Add(new(key, names.GetOrAdd(newest, NameIn), Time(newest)!.Value, Time(newest)!.Value + keptAfterDelete));
        return [.. gone.OrderByDescending(d => d.At)];
    }
    static string NameIn(string file)
    {
        try { return JsonSerializer.Deserialize<Copy>(File.ReadAllText(file), Files.Json)!.Shop.Info.Name; }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or JsonException) { return Path.GetFileName(Path.GetDirectoryName(file)!).Split('.')[0]; }
    }

    public string? Forget(string key)
    {
        lock (gate)
        {
            if (!Gone().Exists(d => d.Key == key)) return "This website is not in the list any more. Refresh the page.";
            return Files.TryDeleteFolder(Path.Combine(root, key)) ? null : "Some files are still in use. Try again in a minute.";
        }
    }

    // ---- A copy to keep somewhere else ----
    // The folder of a shop can also be put on GitHub and added again. Orders are beside it, because they are private. The
    // file is made completely before it is sent, and disappears when it is sent.
    public FileStream Zip(IEnumerable<LiveShop> which)
    {
        var temp = new FileStream(Path.Combine(shops.Root, $"download-{Guid.NewGuid():N}.zip"), FileMode.CreateNew, FileAccess.ReadWrite, FileShare.None, 128 * 1024, FileOptions.DeleteOnClose);
        try
        {
            using (var zip = new ZipArchive(temp, ZipArchiveMode.Create, true))
                foreach (var shop in which)
                {
                    foreach (var file in Directory.EnumerateFiles(shop.Root, "*", SearchOption.AllDirectories))
                    {
                        var name = Path.GetRelativePath(shop.Root, file).Replace('\\', '/');
                        if (!name.StartsWith("history/")) zip.CreateEntryFromFile(file, $"{shop.Slug}/{name}", ShopReader.IsImage(name) ? CompressionLevel.NoCompression : CompressionLevel.Optimal);
                    }
                    if (!shop.Shop.Real || orders.All(shop.Slug) is not { Length: > 0 } sent) continue;
                    using var list = zip.CreateEntry($"{shop.Slug}-orders.json").Open();
                    JsonSerializer.Serialize(list, sent, Files.Json);
                }
            temp.Position = 0;
            return temp;
        }
        catch { temp.Dispose(); throw; }
    }
}
