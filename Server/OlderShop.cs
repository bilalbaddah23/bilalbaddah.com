using System.Net;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

// The shops from before this dashboard, read into the form of shop.json so that they get the WebBloom design and can
// be edited. There are two kinds: ready-made pages with their products in data.js or catalog.json, and programs with
// everything in Content/catalog.json.
static class OlderShop
{
    public sealed record Result(JsonObject Json, List<(string Source, string Target)> Photos);

    // Products as they are collected: every one gets its own id, and every photo a file name that says what is on it.
    sealed class Shelf(string root)
    {
        readonly HashSet<string> ids = [];
        readonly Dictionary<string, string> targets = [];
        public JsonArray Products { get; } = [];
        public List<(string Source, string Target)> Photos => [.. targets.Select(t => (t.Key, t.Value))];

        public string? Photo(string? source, string name)
        {
            source = source?.TrimStart('/');
            if (source is null || !Safe(source) || !File.Exists(Path.Combine(root, source))) return null;
            if (targets.TryGetValue(source, out var target)) return target;
            for (var n = 1; targets.ContainsValue(target = $"photos/{name}{(n == 1 ? "" : "-" + n)}{Path.GetExtension(source).ToLowerInvariant()}"); n++) { }
            return targets[source] = target;
        }

        public void Add(string name, IEnumerable<string?> photos, JsonObject more)
        {
            var id = ShopReader.Slug(name);
            for (var (unique, n) = (id = id.Length == 0 ? "item" : id, 2); !ids.Add(id); n++) id = $"{unique}-{n}";
            if (photos.Select(p => Photo(p, id)).OfType<string>().Distinct().ToArray() is not { Length: > 0 } found) return;
            var product = new JsonObject { ["id"] = id, ["name"] = name, ["photos"] = new JsonArray([.. found.Select(f => (JsonNode)f)]) };
            foreach (var (key, value) in more) if (value is not null) product[key] = value.DeepClone();
            Products.Add(product);
        }
    }

    // ---- Ready-made pages ----
    public static Result? Read(string root, ShopInfo info, string slug)
    {
        string Page(string name) => File.Exists(Path.Combine(root, name)) ? File.ReadAllText(Path.Combine(root, name)) : "";
        var home = Page("index.html");
        if (Data(root) is not { } data) return null;
        var site = data as JsonObject;
        if ((site?["ps"] ?? site?["products"] ?? data) is not JsonArray list) return null;

        var shelf = new Shelf(root);
        foreach (var p in list.OfType<JsonObject>())
        {
            if ((Text(p, "title") ?? Text(p, "name")) is not { } name) continue;
            var id = Text(p, "id") ?? "";
            var photo = new[] { Text(p, "img"), $"images/{id}-lg.webp", $"images/{id}.jpg", $"images/{id}.webp" }.OfType<string>().FirstOrDefault(f => Safe(f) && File.Exists(Path.Combine(root, f)));
            shelf.Add(name, [photo], new() { ["type"] = Text(p, "cat"), ["post"] = Text(p, "src") ?? Text(p, "post") });
        }
        if (shelf.Products.Count == 0) return null;

        string? First(string text, string pattern) => Regex.Match(text, pattern, RegexOptions.Singleline) is { Success: true } m ? Plain(m.Groups[1].Value) : null;
        // Four colours in data.js (paper, ink, accent, tint), or variables in the page or its style sheet.
        var colours = Text(site, "palette")?.Split(' ') ?? [];
        var styles = (First(home, "<body[^>]*style=\"([^\"]*)\"") ?? "") + Page("style.css");
        string? Colour(params string[] names) => names.Select(n => Regex.Match(styles, $@"--{n}:\s*(#[0-9a-fA-F]{{3,6}})\b") is { Success: true } m ? m.Groups[1].Value : null).FirstOrDefault(c => c is not null);
        var phones = (site?["phones"] as JsonArray)?.OfType<JsonObject>().ToList() ?? [];
        var whatsapp = phones.Find(p => p["wa"]?.GetValueKind() == JsonValueKind.True)?["number"]?.ToString();
        // Some have "Beirut · Delivery across Lebanon" as their place.
        var place = Text(site, "place")?.Split('·', StringSplitOptions.TrimEntries | StringSplitOptions.RemoveEmptyEntries) ?? [];
        var visit = string.Join(" · ", place.Where(p => !IsDelivery(p))) is { Length: > 0 } where ? where : null;
        var city = Text(site, "location") is { } c && !c.Contains("eliver") ? c : null;

        return new(new JsonObject
        {
            ["name"] = Text(site, "name") ?? info.Name,
            ["look"] = Look($"{Text(site, "sector")} {info.Name} {slug} {Regex.Match(home, "<title>(.*?)</title>").Groups[1].Value}"),
            ["colors"] = new JsonObject { ["main"] = colours.ElementAtOrDefault(2) ?? Colour("accent", "ink"), ["background"] = colours.ElementAtOrDefault(0) ?? Colour("bg", "paper") },
            ["sells"] = Text(site, "sector"),
            ["tagline"] = Text(site, "headline") ?? First(home, "<h1[^>]*>(.*?)</h1>"),
            ["about"] = Text(site, "lead") ?? First(home, "<meta name=\"description\" content=\"([^\"]*)\""),
            ["address"] = city is null || city == visit ? null : visit, ["city"] = city ?? visit,
            ["instagram"] = info.Instagram, ["whatsapp"] = whatsapp ?? info.WhatsApp, ["phone"] = phones.FirstOrDefault()?["phone"]?.ToString() ?? info.Phone,
            ["delivery"] = place.FirstOrDefault(IsDelivery) ?? Delivery(Text(site, "policy")),
            ["products"] = shelf.Products,
        }, shelf.Photos);
    }

    static JsonNode? Data(string root)
    {
        try
        {
            if (File.Exists(Path.Combine(root, "catalog.json"))) return JsonNode.Parse(File.ReadAllText(Path.Combine(root, "catalog.json")));
            var text = File.ReadAllText(Path.Combine(root, "data.js"));
            // "const site={…};": the object ends at the last brace.
            int from = text.IndexOf('{'), to = text.LastIndexOf('}');
            return from < 0 || to < from ? null : JsonNode.Parse(text[from..(to + 1)]);
        }
        catch (Exception e) when (e is JsonException or FileNotFoundException) { return null; }
    }

    // ---- Programs ----
    public static bool IsProgram(string root) => File.Exists(Path.Combine(root, "Content", "catalog.json"));

    // The program itself can't run here and isn't needed.
    public static void Replace(string root)
    {
        if (ReadProgram(root) is not { } shop) throw new InvalidDataException("The products of this website can't be read automatically. Ask Claude to make it editable.");
        Write(shop, root, root);
        foreach (var folder in new[] { "Content", "wwwroot" }) Files.TryDeleteFolder(Path.Combine(root, folder));
    }

    static Result? ReadProgram(string root)
    {
        JsonObject? site;
        try { site = JsonNode.Parse(File.ReadAllText(Path.Combine(root, "Content", "catalog.json")).TrimStart('\uFEFF')) as JsonObject; }
        catch (JsonException) { return null; }
        if (Text(site, "brand") is not { } name || site!["products"] is not JsonArray list) return null;

        var shelf = new Shelf(root);
        string File1(string? path) => "wwwroot/" + path?.TrimStart('/');
        foreach (var p in list.OfType<JsonObject>())
        {
            if (Text(p, "name") is not { } title) continue;
            // The first sentence describes the product. What follows was a note: "Confirm the price with the shop."
            var text = Sentences(Text(p, "description")).FirstOrDefault() is { } first && !first.StartsWith(title) && !first.Contains("Instagram page")
                ? Regex.Replace(first, @",? (as described in|photographed|shown) (?!on a hanger).*(?=\.$)", "") : null;
            shelf.Add(title, (p["images"] as JsonArray ?? []).Select(i => File1(i?.ToString())), new() { ["type"] = Text(p, "collection"), ["price"] = p["price"]?.DeepClone(), ["text"] = text, ["post"] = Text(p, "source") });
        }
        if (shelf.Products.Count == 0) return null;

        // Notes to ourselves were written behind the address: "Zalka, Lebanon — linked location".
        var branches = (site["branches"] as JsonArray ?? []).OfType<JsonObject>().ToList();
        var places = branches.Select(b => Regex.Replace(Text(b, "name") ?? "", @"\s*[,;—]\s*(as listed|confirm|linked location|visits by).*$", "")).Where(p => p.Length > 0 && !Regex.IsMatch(p, "^(Official|Visit )")).ToList();
        var visit = places.Count == 0 ? null : string.Join(" / ", places);
        var city = visit is null ? null : Regex.Match(visit, @"\b(Beirut|Tripoli|Saida|Tyre|Zahle|Jounieh|Byblos|Jbeil|Nabatieh)\b") is { Success: true } known ? known.Value : Regex.Split(places[0], @"\s*[,·—]\s*| Main Road")[0];
        var hours = Regex.Replace(Text(site, "hours") ?? "", @"\s*[;—]\s*(confirm|contact).*$", "");
        var whatsapp = Text(site, "businessWhatsApp") ?? (Text(site, "contactMode") == "whatsapp" ? Text(site, "phone") : null);
        var social = Text(site, "instagram") ?? "";
        // The colours of the brand are written after the general ones.
        var styles = string.Concat(Directory.Exists(Path.Combine(root, "wwwroot", "css")) ? Directory.GetFiles(Path.Combine(root, "wwwroot", "css"), "*.css").Select(File.ReadAllText) : []);
        string? Colour(string variable) => Regex.Matches(styles, $@"--{variable}:\s*(#[0-9a-fA-F]{{6}})\b").LastOrDefault()?.Groups[1].Value.ToLowerInvariant();

        return new(new JsonObject
        {
            ["name"] = name, ["look"] = Look($"{name} {Text(site, "category")} {string.Join(' ', list.OfType<JsonObject>().Select(p => Text(p, "collection")))}{(Text(site, "marketplace") is null ? "" : " handmade")}"),
            ["colors"] = new JsonObject { ["main"] = Colour("gold") is { } gold && gold != "#88765f" ? gold : Colour("dark"), ["background"] = Colour("paper") },
            ["hero"] = shelf.Photo(File1(Text(site, "hero")), "first-page"),
            ["sells"] = Text(site, "category"), ["tagline"] = Text(site, "tagline"),
            ["about"] = string.Join(' ', Sentences(Text(site, "about")).Where(s => !s.Contains("Made by Nature"))),
            ["city"] = city, ["address"] = visit is null || visit == city || visit == city + ", Lebanon" ? null : visit, ["map"] = branches.Select(b => Text(b, "mapUrl")).FirstOrDefault(m => m is not null),
            ["hours"] = Regex.IsMatch(hours, "confirm|contact", RegexOptions.IgnoreCase) ? null : hours.Replace(",10am", ", 10am"),
            ["instagram"] = social.Contains("instagram.com") ? social : null, ["facebook"] = social.Contains("facebook.com") ? social : null,
            ["whatsapp"] = whatsapp, ["phone"] = ShopReader.Phone(Text(site, "displayPhone")) is null ? (site["businessPhones"] as JsonArray)?.FirstOrDefault()?.ToString() : Text(site, "displayPhone"),
            ["products"] = shelf.Products,
        }, shelf.Photos);
    }

    // ---- For both ----
    public static void Write(Result shop, string from, string to)
    {
        Directory.CreateDirectory(Path.Combine(to, "photos"));
        foreach (var (source, target) in shop.Photos) File.Copy(Path.Combine(from, source), Path.Combine(to, target), true);
        foreach (var empty in shop.Json.Where(p => p.Value is null).Select(p => p.Key).ToList()) shop.Json.Remove(empty);
        Files.Write(Path.Combine(to, "shop.json"), shop.Json.ToJsonString(Files.Json));
    }

    static string Look(string about) => Regex.IsMatch(about, "sport|shoe|sneaker|street|menswear|fitness|gym|trail gear", RegexOptions.IgnoreCase) ? "bold"
        : Regex.IsMatch(about, "kid|baby|gift|handmade|toy|candle|craft", RegexOptions.IgnoreCase) ? "soft" : "clean";

    // The old text was written about the shop: "The boutique lists delivery across Lebanon". Only what is certain is used.
    static string? Delivery(string? policy) => Sentences(policy).FirstOrDefault(s => s.Contains("eliver")) is not { } s || Regex.IsMatch(s, @"\b(ask|asking|confirm|message|include)\b", RegexOptions.IgnoreCase) ? null
        : s.Contains("worldwide") ? "Worldwide delivery" : s.Contains("Lebanon") ? "Delivery across Lebanon" : s.Contains("available") ? "Delivery available" : null;

    static string? Text(JsonObject? o, string key) => o?[key] is JsonValue v && v.TryGetValue<string>(out var s) && s.Trim().Length > 0 ? s.Trim() : null;
    static string[] Sentences(string? text) => Regex.Split(text?.Trim() ?? "", @"(?<=[.!?])\s+(?=[A-Z])") is var all && all[0].Length > 0 ? all : [];
    static bool IsDelivery(string text) => text.StartsWith("Delivery", StringComparison.OrdinalIgnoreCase) || text.StartsWith("Shipping", StringComparison.OrdinalIgnoreCase);
    static bool Safe(string path) => ShopReader.IsImage(path) && !path.Contains("..") && !Path.IsPathRooted(path);
    static string? Plain(string html) => Regex.Replace(WebUtility.HtmlDecode(Regex.Replace(html, "<[^>]+>", " ")), @"\s+", " ").Trim() is { Length: > 0 } text ? text : null;
}
