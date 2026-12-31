using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

// Everything the editor changes. Each save keeps the version from before, so a wrong click never loses anything.
sealed partial class ShopCatalog
{
    public sealed record Version(string Id, DateTimeOffset At);
    public const string Gone = "This website no longer exists. Go back to the list.", NotHere = "This website has ready-made pages, so it can't be edited here.";

    static string History(string root) => Path.Combine(root, "history");
    static string Stamp() => DateTime.UtcNow.ToString("yyyyMMddHHmmss");
    string RootOf(Shop shop) => Path.Combine(Root, shop.Folder);

    // A new folder for a website, never one that is there already. The name can't point outside the shops folder.
    public string NewFolder(string slug)
    {
        for (var time = DateTime.UtcNow; ; time = time.AddSeconds(1))
        {
            var folder = $"{slug}.{time:yyyyMMddHHmmss}";
            if (Directory.Exists(Path.Combine(Root, folder))) continue;
            Directory.CreateDirectory(Path.Combine(Root, folder));
            return folder;
        }
    }

    // ---- A new website, made by hand ----
    public string? Create(string? name, string? slug, string? look)
    {
        name = name?.Trim() ?? "";
        slug = slug?.Trim().ToLowerInvariant() ?? "";
        if (name.Length is 0 or > 60) return "Write the name of the shop.";
        if (!GoodName(slug)) return "Use small letters, numbers and dashes for the address, for example rose-boutique.";
        lock (gate)
        {
            if (Find(slug) is not null) return $"There is already a website with the address {slug}. Choose another address.";
            var folder = NewFolder(slug);
            var root = Path.Combine(Root, folder);
            Files.Write(Path.Combine(root, "shop.json"), ShopJson.Text(new ShopData(name, look ?? "clean"), null));
            Put(slug, "", "", null, folder, ShopReader.Read(root).Info);
        }
        return null;
    }

    // ---- Saving ----
    // Why a change was not saved. The editor opens the field and shows the text beside it.
    public sealed record Refused(string Text, string? Field = null, int? Product = null, bool Conflict = false);

    // "rev" is the version the editor started from. Someone else may have saved since then.
    public Refused? Save(string slug, JsonElement data, int? rev)
    {
        lock (gate)
        {
            if (Find(slug) is not { } shop) return new(Gone);
            if (!shop.Editable) return new(NotHere);
            if (rev is not null && rev != shop.Rev) return new("Someone else saved this website while you were working.", Conflict: true);
            if (data.ValueKind != JsonValueKind.Object) return new("Nothing was sent. Try again.");
            string text;
            try { text = data.GetRawText(); }
            catch (InvalidOperationException) { return new("Nothing was sent. Try again."); }
            using var clean = ShopJson.Parse(text);
            var root = RootOf(shop);
            var before = File.ReadAllText(Path.Combine(root, "shop.json"));
            // What ChatGPT found out about the shop isn't part of the editor, so it is taken from the file.
            var next = JsonObject.Create(clean.RootElement)!;
            next.Remove("research");
            if (Research(before) is { } research) next["research"] = research;
            if (next["name"]?.ToString().Trim() is not { Length: > 0 }) return new("The website needs a name.", "name");
            var sent = JsonSerializer.SerializeToElement(next);
            var read = ShopReader.Read(sent, root);
            if (Check(sent, read.Data) is { } wrong) return wrong;
            if (shop.Real && DemoPrices(read.Data) is { } problem) return new(problem);
            Write(shop, root, before, read);
            return null;
        }
    }

    // Keeps the version from before and puts the new one online.
    void Write(Shop shop, string root, string before, ShopFile next)
    {
        Files.Write(Path.Combine(History(root), $"{shop.Changed.UtcDateTime:yyyyMMddHHmmssfff}.json"), before);
        Files.Write(Path.Combine(root, "shop.json"), ShopJson.Text(next.Data, next.Research));
        (shop.Info, shop.Edited, shop.Rev) = (next.Info, DateTimeOffset.UtcNow, shop.Rev + 1);
        live[shop.Slug] = Open(shop, root, next);
        Save();
        Tidy(root);
    }

    // The reader leaves out what it doesn't understand. In the editor nobody would notice that a number is gone, so
    // it is said instead.
    static Refused? Check(JsonElement sent, ShopData read)
    {
        static bool Has(JsonElement o, string key) => ShopReader.Text(o, key, 600) is not null;
        (string Key, string? Now, string Text)[] links =
        [
            ("whatsapp", read.Whatsapp, "Write the number with the country code, for example +961 3 123 456."),
            ("instagram", read.Instagram, "Write only the name, for example roseboutique."),
            ("facebook", read.Facebook, "Write the name of the page, or copy its link from Facebook."),
            ("tiktok", read.Tiktok, "Write only the name, for example roseboutique."),
            ("map", read.Map, "Open the shop in Google Maps, press Share and copy the link."),
        ];
        foreach (var (key, now, text) in links) if (now is null && Has(sent, key)) return new(text, key);
        if (!sent.TryGetProperty("products", out var list) || list.ValueKind != JsonValueKind.Array) return null;
        if (list.GetArrayLength() > 400) return new("A website can have 400 products. Delete the ones you don't sell any more.");
        var i = 0;
        foreach (var p in list.EnumerateArray())
        {
            if (!Has(p, "name") && !Has(p, "name_ar")) return new("Every product needs a name.", "name", i);
            var known = read.Products[i];
            if (known.Post is null && Has(p, "post")) return new("Copy the link of the post from Instagram. It starts with https://www.instagram.com/.", "post", i);
            if (known.Price is null && (Has(p, "price") || Has(p, "old_price"))) return new("Write the price as a number.", "price", i);
            if (known.OldPrice is null && Has(p, "old_price")) return new("The price before the discount has to be higher than the price now.", "old_price", i);
            i++;
        }
        return null;
    }

    static JsonNode? Research(string json)
    {
        try
        {
            using var shop = ShopJson.Parse(json);
            return shop.RootElement.ValueKind == JsonValueKind.Object && shop.RootElement.TryGetProperty("research", out var research) ? JsonNode.Parse(research.GetRawText()) : null;
        }
        catch (JsonException) { return null; }
    }

    // A real website never shows an invented price.
    static string? DemoPrices(ShopData data)
    {
        var demo = data.Products.Where(p => p.PriceIsDemo is true).Select(p => p.Name).ToList();
        return demo.Count == 0 ? null : $"{(demo.Count == 1 ? "1 product still has" : $"{demo.Count} products still have")} a demo price: {string.Join(", ", demo.Take(4))}{(demo.Count > 4 ? " and more" : "")}. Check these prices first.";
    }

    // Keeps the last 15 versions and the last one of each day before that, for 30 days. Then removes uploaded photos
    // that nothing uses any more. Photos of the last week may belong to a change that isn't saved yet.
    static void Tidy(string root)
    {
        try
        {
            var all = Directory.GetFiles(History(root), "*.json").OrderDescending(StringComparer.Ordinal).ToList();
            var keep = all.Take(15).Concat(all.Skip(15).GroupBy(f => Path.GetFileName(f)[..8]).Take(30).Select(g => g.First())).ToHashSet();
            foreach (var old in all.Where(f => !keep.Contains(f))) File.Delete(old);
            var unused = Directory.GetFiles(Path.Combine(root, "photos"), "up-*").Where(f => DateTime.UtcNow - File.GetLastWriteTimeUtc(f) > TimeSpan.FromDays(7)).ToList();
            if (unused.Count == 0) return;
            var text = string.Concat(keep.Append(Path.Combine(root, "shop.json")).Select(File.ReadAllText));
            foreach (var photo in unused.Where(f => !text.Contains(Path.GetFileName(f)))) File.Delete(photo);
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { }
    }

    // ---- Earlier versions ----
    public List<Version> Versions(Shop shop)
    {
        var folder = History(RootOf(shop));
        if (!Directory.Exists(folder)) return [];
        return [.. Directory.GetFiles(folder, "*.json").Select(f => Path.GetFileNameWithoutExtension(f)).Where(id => Time(id) is not null)
            .OrderDescending(StringComparer.Ordinal).Select(id => new Version(id, Time(id)!.Value))];
    }
    static DateTimeOffset? Time(string id) => DateTimeOffset.TryParseExact(id, "yyyyMMddHHmmssfff", null, System.Globalization.DateTimeStyles.AssumeUniversal, out var time) ? time : null;

    public ShopData? Earlier(Shop shop, string id)
    {
        var root = RootOf(shop);
        var file = Path.Combine(History(root), id + ".json");
        if (Time(id) is null || !File.Exists(file)) return null;
        using var json = ShopJson.Parse(File.ReadAllText(file));
        return ShopReader.Read(json.RootElement, root).Data;
    }

    // ---- Photos ----
    // The browser makes photos smaller before it sends them. The server looks at what a file really is and names it itself.
    public async Task<(Photo? Photo, string? Problem)> AddPhoto(Shop shop, Stream body, CancellationToken stop)
    {
        const int most = 12_000_000;
        using var memory = new MemoryStream();
        var buffer = new byte[64 * 1024];
        for (int n; (n = await body.ReadAsync(buffer, stop)) > 0; memory.Write(buffer, 0, n))
            if (memory.Length + n > most) return (null, "This photo is too big. Choose one below 12 MB.");
        var bytes = memory.GetBuffer().AsMemory(0, (int)memory.Length);
        var type = bytes.Length < 100 ? null : bytes.Span switch
        {
            [0xff, 0xd8, 0xff, ..] => ".jpg",
            [0x89, (byte)'P', (byte)'N', (byte)'G', 0x0d, 0x0a, 0x1a, 0x0a, ..] => ".png",
            [(byte)'R', (byte)'I', (byte)'F', (byte)'F', _, _, _, _, (byte)'W', (byte)'E', (byte)'B', (byte)'P', ..] => ".webp",
            _ => null,
        };
        if (type is null) return (null, "This is not a photo. Choose a JPG, PNG or WebP file.");
        memory.Position = 0;
        var (w, h) = ImageSize.Read(memory);
        if (w is < 1 or > 12_000 || h is < 1 or > 12_000) return (null, "This photo can't be read. Try another one.");
        if (Files.Free(Root) < Files.Reserve) return (null, "There is no room on the server for more photos. Please tell the person who made your website.");
        var folder = Path.Combine(RootOf(shop), "photos");
        Directory.CreateDirectory(folder);
        var all = new DirectoryInfo(folder).GetFiles();
        if (all.Length >= 4000 || all.Sum(f => f.Length) > 3_000_000_000) return (null, "This website has too many photos. Delete products you don't sell any more.");
        var name = $"up-{Stamp()}-{Convert.ToHexString(System.Security.Cryptography.RandomNumberGenerator.GetBytes(4)).ToLowerInvariant()}{type}";
        await File.WriteAllBytesAsync(Path.Combine(folder, name), bytes, stop);
        return (new($"photos/{name}", w, h), null);
    }

    // ---- Demo or real, own domain, sign-in ----
    // "prices" says what happens to demo prices: "right" makes them real prices, "remove" takes them away.
    public string? SetReal(string slug, bool real, string? prices = null)
    {
        lock (gate)
        {
            if (Find(slug) is not { } shop) return Gone;
            if (real)
            {
                if (!shop.Editable) return NotHere;
                var root = RootOf(shop);
                var file = ShopReader.Read(root);
                if (DemoPrices(file.Data) is { } problem)
                {
                    if (prices is not ("right" or "remove")) return problem;
                    var keep = prices == "right";
                    var data = file.Data with
                    {
                        Products = [.. file.Data.Products.Select(p => p.PriceIsDemo is not true ? p
                            : p with { PriceIsDemo = null, Price = keep ? p.Price : null, OldPrice = keep ? p.OldPrice : null })],
                    };
                    using var json = JsonDocument.Parse(ShopJson.Text(data, file.Research));
                    Write(shop, root, File.ReadAllText(Path.Combine(root, "shop.json")), ShopReader.Read(json.RootElement, root));
                }
                shop.Status = "paid";
            }
            else if (shop.Domain is not null) return "Remove the own domain first.";
            shop.Real = real;
            Save();
            return null;
        }
    }

    // A website from a backup, in a new folder. When the website still exists, its settings stay as they are, and the
    // version of now stays as the other version.
    public void BringBack(Shop before, string folder, ShopInfo info)
    {
        string? gone = null;
        lock (gate)
        {
            var shop = Find(before.Slug) ?? before;
            if (shop == before)
            {
                shop.Other = null;
                if (shop.Domain is { } domain && book.Shops.Exists(s => domain.Equals(s.Domain, StringComparison.OrdinalIgnoreCase))) shop.Domain = null;
                if (shop.Login is { } login && ByLogin(login.Username) is not null) shop.Login = null;
            }
            else (gone, shop.Other) = Broken(shop.Slug) ? (shop.Folder, shop.Other) : (shop.Other, shop.Folder);
            (shop.Folder, shop.Info, shop.Edited, shop.Rev) = (folder, info, DateTimeOffset.UtcNow, shop.Rev + 1);
            live[shop.Slug] = Open(shop);
            if (shop == before)
            {
                book.Shops.Add(shop);
                if (book.Deleted.TryGetValue(shop.Repo, out var deleted) && deleted.Remove(shop.Slug) && deleted.Count == 0) book.Deleted.Remove(shop.Repo);
            }
            Save();
        }
        if (gone is not null) Files.TryDeleteFolder(Path.Combine(Root, gone));
    }

    public string? SetDomain(string slug, string? domain)
    {
        lock (gate)
        {
            if (Find(slug) is not { } shop) return Gone;
            if (domain is not null && !shop.Real) return "Make it a real website first.";
            if (domain is not null && book.Shops.Find(s => s != shop && domain.Equals(s.Domain, StringComparison.OrdinalIgnoreCase)) is { } other) return $"{other.Info.Name} already uses this domain.";
            shop.Domain = domain;
            Save();
            return null;
        }
    }

    public Shop? ByLogin(string username) { lock (gate) return book.Shops.Find(s => s.Login?.Matches(username) == true); }
    public string? SetLogin(string slug, AdminAccount? account)
    {
        lock (gate)
        {
            if (Find(slug) is not { } shop) return Gone;
            if (account is not null && !shop.Editable) return NotHere;
            if (account is not null && ByLogin(account.Username) is { } other && other != shop) return $"{other.Info.Name} already uses this username. Choose another one.";
            shop.Login = account;
            Save();
            return null;
        }
    }

    // ---- Two versions of the whole website ----
    // After an update from GitHub over an edited shop, or after older pages were made editable, both are kept.
    public string? Swap(string slug)
    {
        lock (gate)
        {
            if (Find(slug) is not { } shop) return Gone;
            if (shop.Other is not { } other) return "There is no other version.";
            var root = Path.Combine(Root, other);
            if (!Directory.Exists(root)) { shop.Other = null; Save(); return "The files of the other version are gone."; }
            var info = ShopReader.Info(root, slug);
            if (shop.Real && info.Kind != "data") return "The other version can't be a real website, because it can't be edited.";
            if (shop.Real && DemoPrices(ShopReader.Read(root).Data) is not null) return "The other version still has demo prices. Switch this website back to a demo first.";
            (shop.Folder, shop.Other, shop.Info, shop.Edited, shop.Rev) = (other, shop.Folder, info, DateTimeOffset.UtcNow, shop.Rev + 1);
            live[slug] = Open(shop);
            Save();
            return null;
        }
    }

    // Puts the products, photos and texts of older ready-made pages into the WebBloom design.
    public string? MakeEditable(string slug)
    {
        lock (gate)
        {
            if (Find(slug) is not { } shop) return Gone;
            if (shop.Editable) return null;
            var from = RootOf(shop);
            if (OlderShop.Read(from, shop.Info, slug) is not { } older) return "The products of this website can't be read automatically. Ask Claude to make it editable.";
            var folder = NewFolder(slug);
            var root = Path.Combine(Root, folder);
            OlderShop.Write(older, from, root);
            var info = ShopReader.Read(root).Info;
            var gone = shop.Other;
            (shop.Folder, shop.Other, shop.Info, shop.Edited, shop.Rev) = (folder, shop.Folder, info, DateTimeOffset.UtcNow, shop.Rev + 1);
            live[slug] = Open(shop);
            Save();
            if (gone is not null) Files.TryDeleteFolder(Path.Combine(Root, gone));
            return null;
        }
    }
}
