using System.Globalization;
using System.Net;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;
using System.Text.Unicode;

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

// A shop as it is written in shop.json. The editor, the preview and the shop page use the same names.
sealed record Photo(string Src, int W, int H);
sealed record ShopColors(string? Main, string? Background);
sealed record Product(string Id, string Name)
{
    public string? NameAr { get; init; }
    public string? Type { get; init; }
    public string? TypeAr { get; init; }
    public decimal? Price { get; init; }
    public decimal? OldPrice { get; init; }
    public bool? PriceIsDemo { get; init; }
    public bool? SoldOut { get; init; }
    public bool? Hidden { get; init; }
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
    public ShopColors? Colors { get; init; }
    public Photo? Logo { get; init; }
    public Photo? Hero { get; init; }
    public string? Notice { get; init; }
    public string? NoticeAr { get; init; }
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
    public string? Whatsapp { get; init; }
    public string? Phone { get; init; }
    public string? Facebook { get; init; }
    public string? Tiktok { get; init; }
    public string? Delivery { get; init; }
    public string? DeliveryAr { get; init; }
    public decimal? DeliveryFee { get; init; }
    public decimal? FreeDeliveryFrom { get; init; }
    public string? Payment { get; init; }
    public string? PaymentAr { get; init; }
    public string? Exchange { get; init; }
    public string? ExchangeAr { get; init; }
    public string Currency { get; init; } = "USD";
    public Product[] Products { get; init; } = [];

    // What visitors get: without hidden products and without products that have no photo yet.
    public ShopData Public() => this with { Colors = null, Products = [.. Products.Where(p => p.Hidden != true && p.Photos.Length > 0)] };
}

// Everything that is read from a shop folder. "Research" is only for the dashboard and never gets into Data.
sealed record ShopFile(ShopData Data, string Variables, ShopInfo Info, string? Research);

static class ShopJson
{
    sealed class PhotoAsPath : JsonConverter<Photo>
    {
        public override Photo Read(ref Utf8JsonReader reader, Type type, JsonSerializerOptions options) => throw new NotSupportedException();
        public override void Write(Utf8JsonWriter writer, Photo value, JsonSerializerOptions options) => writer.WriteStringValue(value.Src);
    }

    // For web pages: everything that could end a script block is escaped.
    public static readonly JsonSerializerOptions Page = new(JsonSerializerDefaults.Web)
    {
        PropertyNamingPolicy = JsonNamingPolicy.SnakeCaseLower, Encoder = JavaScriptEncoder.Create(UnicodeRanges.All), DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
    };
    static readonly JsonSerializerOptions file = new(Page)
    {
        WriteIndented = true, Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping, Converters = { new PhotoAsPath() },
    };

    // Accepts small mistakes. Half of an emoji ("\ud83d" alone, after a text was cut) can't be read as text, so it is left out.
    public static JsonDocument Parse(string text) => JsonDocument.Parse(
        Regex.Replace(text.TrimStart('\uFEFF'), @"(\\u[dD][89abAB]\w\w\\u[dD][c-fC-F]\w\w|\\[^u])|\\u[dD][89a-fA-F]\w\w", "$1"),
        new() { AllowTrailingCommas = true, CommentHandling = JsonCommentHandling.Skip });

    // The text of shop.json, in the same form ChatGPT writes it.
    public static string Text(ShopData data, string? research)
    {
        var shop = JsonSerializer.SerializeToNode(data, file)!.AsObject();
        if (research is not null) shop["research"] = JsonNode.Parse(research);
        return shop.ToJsonString(file);
    }
}

// Reads a folder with shop.json and photos. It accepts small mistakes (a price written as "45$", sizes in one
// line of text) and reports what it had to leave out.
static class ShopReader
{
    static readonly string[] imageTypes = [".jpg", ".jpeg", ".png", ".webp", ".avif", ".gif"];
    public static bool IsImage(string path) => imageTypes.Contains(Path.GetExtension(path).ToLowerInvariant());

    public static ShopFile Read(string folder)
    {
        try
        {
            using var doc = ShopJson.Parse(File.ReadAllText(Path.Combine(folder, "shop.json")));
            return Read(doc.RootElement, folder);
        }
        catch (JsonException e) { throw new InvalidDataException($"shop.json has a mistake on line {(e.LineNumber ?? 0) + 1}."); }
    }

    // For both kinds of shops: shop.json with photos, and ready-made pages.
    public static ShopInfo Info(string folder, string slug) => File.Exists(Path.Combine(folder, "shop.json")) ? Read(folder).Info : ReadPages(folder, slug);

    // Also used for a change from the editor. The photos have to be in the folder already.
    public static ShopFile Read(JsonElement s, string folder)
    {
        if (s.ValueKind != JsonValueKind.Object) throw new InvalidDataException("shop.json doesn't contain a shop.");
        var name = Text(s, "name", 60) ?? throw new InvalidDataException("The shop has no name.");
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
        var lost = 0;
        var ids = new HashSet<string>();
        if (s.TryGetProperty("products", out var list) && list.ValueKind == JsonValueKind.Array)
            foreach (var p in list.EnumerateArray().Where(p => p.ValueKind == JsonValueKind.Object).Take(400))
            {
                var title = Text(p, "name", 90) ?? Text(p, "name_ar", 90);
                if (title is null) continue;
                var wanted = Texts(p, "photos", 12, 300);
                if (wanted.Length == 0 && Source(p, "photo") is { } single) wanted = [single];
                var photos = wanted.Select(Find).OfType<Photo>().Distinct().ToArray();
                lost += wanted.Length - photos.Length;
                var hidden = Flag(p, "hidden");
                if (photos.Length == 0 && !hidden) noPhoto.Add(title);
                var id = Address(Text(p, "id", 200) ?? title);
                for (var (unique, n) = (id, 2); !ids.Add(id); n++) id = $"{unique}-{n}";
                var price = Price(p, "price");
                var old = Price(p, "old_price");
                var isDemo = price is not null && Flag(p, "price_is_demo");
                products.Add(new(id, title)
                {
                    NameAr = Text(p, "name_ar", 90), Type = Text(p, "type", 40), TypeAr = Text(p, "type_ar", 40),
                    Price = price, OldPrice = old > price ? old : null, PriceIsDemo = isDemo ? true : null,
                    SoldOut = Flag(p, "sold_out") ? true : null, Hidden = hidden ? true : null,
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
        var (main, background) = (Colours.Clean(Text(colours, "main", 20)), Colours.Clean(Text(colours, "background", 20)));
        var hero = Find(Source(s, "hero"));
        // Often the big photo is a copy of a product photo. As one and the same photo it isn't shown twice.
        var shown = products.SelectMany(p => p.Photos).ToList();
        if (hero is not null && !shown.Contains(hero)) hero = shown.Find(f => (f.W, f.H) == (hero.W, hero.H) && SameFile(Path.Combine(folder, f.Src), Path.Combine(folder, hero.Src))) ?? hero;
        var logo = Find(Source(s, "logo"));

        if (whatsapp is null && instagram is null) notes.Add("No WhatsApp and no Instagram, so customers can't order.");
        else if (whatsapp is null) notes.Add("No WhatsApp number. Orders go to Instagram.");
        var seen = products.FindAll(p => p.Hidden is null && p.Photos.Length > 0);
        var demo = seen.Count(p => p.PriceIsDemo is true);
        if (seen.Count == 0) notes.Add("No products with photos.");
        if (noPhoto.Count > 0) notes.Add($"Not shown because the photo is missing: {string.Join(", ", noPhoto.Take(5))}{(noPhoto.Count > 5 ? $" and {noPhoto.Count - 5} more" : "")}.");
        else if (lost > 0) notes.Add(lost == 1 ? "1 photo in the list is missing." : $"{lost} photos in the list are missing.");
        var small = seen.Count(p => p.Photos[0] is { W: > 0 } f && Math.Min(f.W, f.H) < 450);
        if (small > 0) notes.Add(small == 1 ? "1 product photo is small and can look blurry." : $"{small} product photos are small and can look blurry.");
        var noPrice = seen.Count(p => p.Price is null);
        if (noPrice > 0) notes.Add(noPrice == 1 ? "1 product has no price." : $"{noPrice} products have no price.");
        if (demo > 0) notes.Add(demo == 1 ? "1 price is a demo price." : $"{demo} of {seen.Count} prices are demo prices.");
        var missing = Texts(research, "missing", 12, 80);
        if (missing.Length > 0) notes.Add("Not found: " + string.Join(", ", missing) + ".");

        var data = new ShopData(name, look)
        {
            NameAr = Text(s, "name_ar", 60), Sells = Text(s, "sells", 80), SellsAr = Text(s, "sells_ar", 80),
            Colors = main is null && background is null ? null : new(main, background), Logo = logo, Hero = hero,
            Notice = Text(s, "notice", 160), NoticeAr = Text(s, "notice_ar", 160), Tagline = Text(s, "tagline", 160), TaglineAr = Text(s, "tagline_ar", 160),
            About = Text(s, "about", 1200), AboutAr = Text(s, "about_ar", 1200), City = Text(s, "city", 60), CityAr = Text(s, "city_ar", 60),
            Address = Text(s, "address", 200), AddressAr = Text(s, "address_ar", 200), Map = SafeLink(Text(s, "map", 600)),
            Hours = Text(s, "hours", 200), HoursAr = Text(s, "hours_ar", 200),
            Instagram = instagram, Whatsapp = whatsapp, Phone = Text(s, "phone", 40), Facebook = Facebook(Text(s, "facebook", 300)), Tiktok = Tiktok(Text(s, "tiktok", 200)),
            DeliveryFee = Price(s, "delivery_fee", true), FreeDeliveryFrom = Price(s, "free_delivery_from"),
            Delivery = Text(s, "delivery", 300), DeliveryAr = Text(s, "delivery_ar", 300), Payment = Text(s, "payment", 300), PaymentAr = Text(s, "payment_ar", 300),
            Exchange = Text(s, "exchange", 300), ExchangeAr = Text(s, "exchange_ar", 300),
            Currency = Regex.Match(Text(s, "currency", 10)?.ToUpperInvariant() ?? "", "^[A-Z]{3}$") is { Success: true } m ? m.Value : "USD",
            Products = [.. products],
        };
        var info = new ShopInfo(name, "data")
        {
            Instagram = instagram, WhatsApp = whatsapp, Phone = data.Phone, City = data.City,
            Photo = (hero ?? seen.FirstOrDefault()?.Photos[0] ?? logo)?.Src, Products = seen.Count, DemoPrices = demo,
            Followers = Price(research, "followers") is { } f and > 0 and < 1_000_000_000 ? (int)f : null,
            Personal = Text(research, "personal_line", 300), Domain = Domain(Text(research, "domain_idea", 80)), Notes = notes,
        };
        return new(data, Colours.Variables(main, background, look), info, research.ValueKind == JsonValueKind.Object ? research.GetRawText() : null);
    }

    public static string? Text(JsonElement o, string key, int max)
    {
        if (o.ValueKind != JsonValueKind.Object || !o.TryGetProperty(key, out var v)) return null;
        var text = v.ValueKind switch { JsonValueKind.String => v.GetString(), JsonValueKind.Number => v.GetRawText(), _ => null };
        text = Regex.Replace(text ?? "", @"[^\S\n]+", " ").Trim();
        if (text.Length == 0 || text is "…" or "..." or "-" or "null" or "N/A" or "n/a") return null;
        if (text.Length <= max) return text;
        return text[..(char.IsHighSurrogate(text[max - 1]) ? max - 1 : max)].TrimEnd() + "…";
    }

    // A photo is written as "photos/1.jpg" or as { "src": "photos/1.jpg" }.
    static string? Source(JsonElement o, string key) => o.TryGetProperty(key, out var v) && v.ValueKind == JsonValueKind.Object ? Text(v, "src", 300) : Text(o, key, 300);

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

    static decimal? Price(JsonElement o, string key, bool zero = false)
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
        return value is > 0 and < 10_000_000_000 || zero && value == 0 ? Math.Round(value.Value, 2) / 1.00m : null;
    }

    static bool SameFile(string a, string b) => new FileInfo(a).Length == new FileInfo(b).Length && File.ReadAllBytes(a).AsSpan().SequenceEqual(File.ReadAllBytes(b));

    // The last part of a product's web address. At most 60 characters and a number, so a long name doesn't give a
    // long link, and it stays the same when the shop is saved and read again. IIS never opens an address with /bin.
    static string Address(string text) => Slug(text) is not { Length: > 0 } id ? "item" : id == "bin" ? "bin-1" : Regex.IsMatch(id, @"^.{1,60}?(-\d{1,3})?$") ? id : id[..60].TrimEnd('-');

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

    // Social pages may be written as a name, as @name or as a link.
    static string? Facebook(string? text) => text is null ? null : Regex.IsMatch(text, @"^@?[A-Za-z0-9.]{3,60}$") && !text.Contains(".com") ? "https://www.facebook.com/" + text.TrimStart('@')
        : SafeLink(text.Contains("://") ? text : "https://" + text) is { } link && Regex.IsMatch(new Uri(link).Host, @"^((www|m|web)\.)?(facebook\.com|fb\.com|fb\.me)$") ? link : null;
    static string? Tiktok(string? text) => Regex.Match(text ?? "", @"^(?:(?:https?://)?(?:www\.|m\.)?tiktok\.com/)?@?([A-Za-z0-9._]{2,30})/?(?:\?.*)?$") is { Success: true } m ? m.Groups[1].Value : null;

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
