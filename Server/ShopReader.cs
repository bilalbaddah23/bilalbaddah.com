using System.Globalization;
using System.Net;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;

// What the dashboard shows about a shop.
sealed record ShopInfo(string Name, string Kind)
{
    public string? Instagram { get; init; }
    public string? WhatsApp { get; init; }
    public string? Phone { get; init; }
    public string? City { get; init; }
    public string? Photo { get; init; }
    public int Products { get; init; }
    public int DemoPrices { get; init; }
    public int? Followers { get; init; }
    public string? Personal { get; init; }
    public string? Domain { get; init; }
    public List<string> Notes { get; init; } = [];
}

// What a shop page needs, taken from shop.json. The "research" part never gets in here.
sealed record Photo(string Src, int W, int H);
sealed record Product(string Id, string Name)
{
    public string? NameAr { get; init; }
    public string? Type { get; init; }
    public string? TypeAr { get; init; }
    public decimal? Price { get; init; }
    public decimal? Old { get; init; }
    public bool? Demo { get; init; }
    public string[]? Sizes { get; init; }
    public string[]? Colors { get; init; }
    public string? Text { get; init; }
    public string? TextAr { get; init; }
    public string? Post { get; init; }
    public Photo[] Photos { get; init; } = [];
}
sealed record ShopData(string Name, string Look)
{
    public string? NameAr { get; init; }
    public string? Sells { get; init; }
    public string? SellsAr { get; init; }
    public string? Logo { get; init; }
    public Photo? Hero { get; init; }
    public string? Tagline { get; init; }
    public string? TaglineAr { get; init; }
    public string? About { get; init; }
    public string? AboutAr { get; init; }
    public string? City { get; init; }
    public string? CityAr { get; init; }
    public string? Address { get; init; }
    public string? AddressAr { get; init; }
    public string? Map { get; init; }
    public string? Hours { get; init; }
    public string? HoursAr { get; init; }
    public string? Instagram { get; init; }
    public string? WhatsApp { get; init; }
    public string? Phone { get; init; }
    public string? Delivery { get; init; }
    public string? DeliveryAr { get; init; }
    public string? Payment { get; init; }
    public string? PaymentAr { get; init; }
    public string? Exchange { get; init; }
    public string? ExchangeAr { get; init; }
    public string Currency { get; init; } = "USD";
    public Product[] Products { get; init; } = [];
}

// Reads a folder with shop.json and photos. It accepts small mistakes (a price written as "45$", sizes in one
// line of text) and reports what it had to leave out.
static class ShopReader
{
    static readonly string[] imageTypes = [".jpg", ".jpeg", ".png", ".webp", ".avif", ".gif"];
    public static bool IsImage(string path) => imageTypes.Contains(Path.GetExtension(path).ToLowerInvariant());

    public static (ShopData Data, string Variables, ShopInfo Info) Read(string folder)
    {
        JsonDocument doc;
        try
        {
            doc = JsonDocument.Parse(File.ReadAllText(Path.Combine(folder, "shop.json")).TrimStart('\uFEFF'),
                new JsonDocumentOptions { AllowTrailingCommas = true, CommentHandling = JsonCommentHandling.Skip });
        }
        catch (JsonException e) { throw new InvalidDataException($"shop.json has a mistake on line {(e.LineNumber ?? 0) + 1}."); }
        using var _ = doc;
        var s = doc.RootElement;
        if (s.ValueKind != JsonValueKind.Object) throw new InvalidDataException("shop.json doesn't contain a shop.");
        var name = Text(s, "name", 60) ?? throw new InvalidDataException("shop.json has no shop name.");
        var notes = new List<string>();

        // Photo names are matched without looking at capitals: "Photos/Dress.JPG" finds "photos/dress.jpg".
        var files = Directory.EnumerateFiles(folder, "*", SearchOption.AllDirectories).Select(f => Path.GetRelativePath(folder, f).Replace('\\', '/'))
            .Where(IsImage).GroupBy(f => f, StringComparer.OrdinalIgnoreCase).ToDictionary(g => g.Key, g => g.First(), StringComparer.OrdinalIgnoreCase);
        var sizes = new Dictionary<string, Photo>();
        Photo? Find(string? src)
        {
            if (src is null) return null;
            var path = Regex.Replace(src.Replace('\\', '/'), @"^(\./|/)+", "");
            if (!files.TryGetValue(path, out var file) && !files.TryGetValue("photos/" + path, out file)) return null;
            if (sizes.TryGetValue(file, out var known)) return known;
            var (w, h) = ImageSize.Read(Path.Combine(folder, file));
            return sizes[file] = new(file, w, h);
        }

        var products = new List<Product>();
        List<string> noPhoto = [];
        int lost = 0, demo = 0;
        var ids = new HashSet<string>();
        if (s.TryGetProperty("products", out var list) && list.ValueKind == JsonValueKind.Array)
            foreach (var p in list.EnumerateArray().Where(p => p.ValueKind == JsonValueKind.Object).Take(400))
            {
                var title = Text(p, "name", 90) ?? Text(p, "name_ar", 90);
                if (title is null) continue;
                var wanted = Texts(p, "photos", 12, 300);
                if (wanted.Length == 0 && Text(p, "photo", 300) is { } single) wanted = [single];
                var photos = wanted.Select(Find).OfType<Photo>().Distinct().ToArray();
                lost += wanted.Length - photos.Length;
                if (photos.Length == 0) { noPhoto.Add(title); continue; }
                var id = Slug(Text(p, "id", 60) ?? title);
                if (id.Length == 0) id = "item";
                for (var (unique, n) = (id, 2); !ids.Add(id); n++) id = $"{unique}-{n}";
                var price = Price(p, "price");
                var old = Price(p, "old_price");
                var isDemo = price is not null && Flag(p, "price_is_demo");
                if (isDemo) demo++;
                products.Add(new(id, title)
                {
                    NameAr = Text(p, "name_ar", 90), Type = Text(p, "type", 40), TypeAr = Text(p, "type_ar", 40),
                    Price = price, Old = old > price ? old : null, Demo = isDemo ? true : null,
                    Sizes = Some(Texts(p, "sizes", 30, 24)), Colors = Some(Texts(p, "colors", 20, 30)),
                    Text = Text(p, "text", 900), TextAr = Text(p, "text_ar", 900),
                    Post = InstagramLink(Text(p, "post", 300)), Photos = photos,
                });
            }

        var research = s.TryGetProperty("research", out var r) && r.ValueKind == JsonValueKind.Object ? r : default;
        var colours = s.TryGetProperty("colors", out var c) && c.ValueKind == JsonValueKind.Object ? c : default;
        var look = Text(s, "look", 20)?.ToLowerInvariant();
        if (look is not ("bold" or "soft" or "clean")) look = "clean";
        var whatsapp = Phone(Text(s, "whatsapp", 200));
        var instagram = Handle(Text(s, "instagram", 200));
        var hero = Find(Text(s, "hero", 300));
        var logo = Find(Text(s, "logo", 300));

        if (whatsapp is null && instagram is null) notes.Add("No WhatsApp and no Instagram, so customers can't order.");
        else if (whatsapp is null) notes.Add("No WhatsApp number. Orders go to Instagram.");
        if (products.Count == 0) notes.Add("No products with photos.");
        if (noPhoto.Count > 0) notes.Add($"Hidden because the photo is missing: {string.Join(", ", noPhoto.Take(5))}{(noPhoto.Count > 5 ? $" and {noPhoto.Count - 5} more" : "")}.");
        else if (lost > 0) notes.Add(lost == 1 ? "1 photo in the list is missing." : $"{lost} photos in the list are missing.");
        var small = products.Count(p => p.Photos[0] is { W: > 0 } f && Math.Min(f.W, f.H) < 450);
        if (small > 0) notes.Add(small == 1 ? "1 product photo is small and can look blurry." : $"{small} product photos are small and can look blurry.");
        var noPrice = products.Count(p => p.Price is null);
        if (noPrice > 0) notes.Add(noPrice == 1 ? "1 product has no price." : $"{noPrice} products have no price.");
        if (demo > 0) notes.Add($"{demo} of {products.Count} prices are demo prices.");
        var missing = Texts(research, "missing", 12, 80);
        if (missing.Length > 0) notes.Add("Not found: " + string.Join(", ", missing) + ".");

        var data = new ShopData(name, look)
        {
            NameAr = Text(s, "name_ar", 60), Sells = Text(s, "sells", 80), SellsAr = Text(s, "sells_ar", 80),
            Logo = logo?.Src, Hero = hero, Tagline = Text(s, "tagline", 160), TaglineAr = Text(s, "tagline_ar", 160),
            About = Text(s, "about", 1200), AboutAr = Text(s, "about_ar", 1200), City = Text(s, "city", 60), CityAr = Text(s, "city_ar", 60),
            Address = Text(s, "address", 200), AddressAr = Text(s, "address_ar", 200), Map = SafeLink(Text(s, "map", 600)),
            Hours = Text(s, "hours", 200), HoursAr = Text(s, "hours_ar", 200),
            Instagram = instagram, WhatsApp = whatsapp, Phone = Text(s, "phone", 40),
            Delivery = Text(s, "delivery", 300), DeliveryAr = Text(s, "delivery_ar", 300), Payment = Text(s, "payment", 300), PaymentAr = Text(s, "payment_ar", 300),
            Exchange = Text(s, "exchange", 300), ExchangeAr = Text(s, "exchange_ar", 300),
            Currency = Regex.Match(Text(s, "currency", 10)?.ToUpperInvariant() ?? "", "^[A-Z]{3}$") is { Success: true } m ? m.Value : "USD",
            Products = [.. products],
        };
        var info = new ShopInfo(name, "data")
        {
            Instagram = instagram, WhatsApp = whatsapp, Phone = data.Phone, City = data.City,
            Photo = (hero ?? products.FirstOrDefault()?.Photos[0])?.Src, Products = products.Count, DemoPrices = demo,
            Followers = Price(research, "followers") is { } f and > 0 and < 1_000_000_000 ? (int)f : null,
            Personal = Text(research, "personal_line", 300), Domain = Domain(Text(research, "domain_idea", 80)), Notes = notes,
        };
        return (data, Colours.Variables(Colours.Clean(Text(colours, "main", 20)), Colours.Clean(Text(colours, "background", 20)), look), info);
    }

    static string? Text(JsonElement o, string key, int max)
    {
        if (o.ValueKind != JsonValueKind.Object || !o.TryGetProperty(key, out var v)) return null;
        var text = v.ValueKind switch { JsonValueKind.String => v.GetString(), JsonValueKind.Number => v.GetRawText(), _ => null };
        text = Regex.Replace(text ?? "", @"[^\S\n]+", " ").Trim();
        if (text.Length == 0 || text is "…" or "..." or "-" or "null" or "N/A" or "n/a") return null;
        return text.Length <= max ? text : text[..max].TrimEnd() + "…";
    }

    static string[] Texts(JsonElement o, string key, int most, int max)
    {
        if (o.ValueKind != JsonValueKind.Object || !o.TryGetProperty(key, out var v)) return [];
        var all = v.ValueKind == JsonValueKind.Array
            ? v.EnumerateArray().Select(x => x.ValueKind switch
            {
                JsonValueKind.String => x.GetString(), JsonValueKind.Number => x.GetRawText(),
                JsonValueKind.Object => Text(x, "name", max) ?? Text(x, "src", max), _ => null,
            })
            : (Text(o, key, 600) ?? "").Split([',', '،', ';', '\n']);
        return [.. all.Select(x => x?.Trim() ?? "").Where(x => x.Length > 0 && x.Length <= max && x != "…").Distinct(StringComparer.OrdinalIgnoreCase).Take(most)];
    }

    static string[]? Some(string[] list) => list.Length == 0 ? null : list;
    static bool Flag(JsonElement o, string key) => o.TryGetProperty(key, out var v) &&
        (v.ValueKind == JsonValueKind.True || v.ValueKind == JsonValueKind.String && v.GetString()?.ToLowerInvariant() is "true" or "yes");

    static decimal? Price(JsonElement o, string key)
    {
        if (o.ValueKind != JsonValueKind.Object || !o.TryGetProperty(key, out var v)) return null;
        decimal? value = null;
        if (v.ValueKind == JsonValueKind.Number && v.TryGetDecimal(out var n)) value = n;
        else if (v.ValueKind == JsonValueKind.String && Regex.Match(v.GetString()!, @"\d[\d.,]*") is { Success: true } m)
        {
            // "1,500,000" and "1.500.000" have thousands marks, "12,50" and "12.50" don't.
            var text = Regex.Replace(m.Value.TrimEnd('.', ','), @"[.,](?=\d{3}(\D|$))", "").Replace(',', '.');
            if (decimal.TryParse(text, NumberStyles.AllowDecimalPoint, CultureInfo.InvariantCulture, out n)) value = n;
        }
        return value is > 0 and < 10_000_000_000 ? Math.Round(value.Value, 2) / 1.00m : null;
    }

    public static string Slug(string text) => Regex.Replace(Regex.Replace(text.Normalize(NormalizationForm.FormD).ToLowerInvariant(), @"\p{Mn}+|['’]", ""), "[^a-z0-9]+", "-").Trim('-');

    public static string? Phone(string? text)
    {
        var digits = string.Concat((text ?? "").Split('?')[0].Where(char.IsDigit).Select(c => (char)('0' + (int)char.GetNumericValue(c))));
        if (digits.StartsWith("00")) digits = digits[2..];
        if (digits.StartsWith("961")) digits = digits[3..];
        else if (digits.Length >= 10) return digits.Length <= 15 ? digits : null;
        digits = digits.TrimStart('0');
        return digits.Length is 7 or 8 ? "961" + digits : null;
    }

    public static string? Handle(string? text)
    {
        var m = Regex.Match(text ?? "", @"^(?:(?:https?://)?(?:www\.)?(?:instagram\.com|ig\.me/m)/|@)?([A-Za-z0-9._]{1,30})/?(?:\?.*)?$");
        return m.Success && m.Groups[1].Value is not ("p" or "reel" or "explore") ? m.Groups[1].Value : null;
    }

    static string? Domain(string? text) => Regex.Match(text?.ToLowerInvariant() ?? "", @"[a-z0-9-]+(\.[a-z]{2,})+") is { Success: true } m ? m.Value : null;
    static string? SafeLink(string? text) => Uri.TryCreate(text, UriKind.Absolute, out var u) && u.Scheme == Uri.UriSchemeHttps && u.UserInfo.Length == 0 ? u.AbsoluteUri : null;
    static string? InstagramLink(string? text) => SafeLink(text) is { } link && new Uri(link).Host is "www.instagram.com" or "instagram.com" ? link : null;

    // A folder with ready-made pages: the name and contacts are read from the home page and its data file.
    public static ShopInfo ReadPages(string folder, string slug)
    {
        var html = File.ReadAllText(Path.Combine(folder, "index.html"));
        var text = html;
        foreach (var file in new[] { "data.js", "js/data.js", "assets/data.js" }.Select(f => Path.Combine(folder, f)).Where(File.Exists))
            text += "\n" + (new FileInfo(file).Length < 2_000_000 ? File.ReadAllText(file) : "");
        if (Regex.IsMatch(html, @"%PUBLIC_URL%|src=""/?src/|/@vite/")) throw new InvalidDataException("This is source code that still has to be built, not a finished website.");
        string? First(params string[] patterns) => patterns.Select(p => Regex.Match(text, p, RegexOptions.IgnoreCase)).Where(m => m.Success)
            .Select(m => WebUtility.HtmlDecode(m.Groups[1].Value).Trim()).FirstOrDefault(x => x.Length is > 0 and <= 80);
        var title = WebUtility.HtmlDecode(Regex.Match(html, "<title>(.*?)</title>", RegexOptions.IgnoreCase | RegexOptions.Singleline).Groups[1].Value).Trim();
        var name = First(@"(?:const|let|var)\s+(?:site|store|shop)\s*=\s*\{[^\[\]]*?""?name""?\s*:\s*""([^""]+)""", @"""brand""\s*:\s*""([^""]+)""", @"property=""og:site_name""\s+content=""([^""]+)""")
            ?? title.Split([" · ", " | ", " – ", " - "], StringSplitOptions.TrimEntries).LastOrDefault(x => x.Length > 0) ?? slug;
        var phone = First(@"href=""tel:([^""]+)""", @"phones""?\s*:\s*\[\s*""([^""]+)""");
        var whatsapp = Phone(First(@"wa\.me/(\+?\d{8,15})", @"api\.whatsapp\.com/send/?\?phone=(\+?\d{8,15})"));
        var instagram = Handle(First(@"ig\.me/m/([A-Za-z0-9._]{1,30})", @"instagram\.com/([A-Za-z0-9._]{1,30})/?[""?]", @"""?handle""?\s*:\s*""@?([A-Za-z0-9._]{1,30})"""));
        var photo = Regex.Matches(html, @"(?:src|href|content)=""(?:\./)?([^"":?#]+\.(?:webp|jpe?g|png))""", RegexOptions.IgnoreCase).Select(m => WebUtility.HtmlDecode(m.Groups[1].Value))
            .FirstOrDefault(p => !p.Contains("..") && !p.StartsWith('/') && File.Exists(Path.Combine(folder, p)) && new FileInfo(Path.Combine(folder, p)).Length > 6000);
        var notes = new List<string>();
        if (whatsapp is null && instagram is null) notes.Add("No WhatsApp or Instagram link found in the pages.");
        return new(name, "pages") { Instagram = instagram, WhatsApp = whatsapp, Phone = phone, Photo = photo, Notes = notes };
    }
}
