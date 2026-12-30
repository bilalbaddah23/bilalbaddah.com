using System.Net;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

// The shops from before this dashboard have ready-made pages with their products in data.js or catalog.json. This
// reads them, so such a shop can move to the WebBloom design and be edited.
static class OlderShop
{
    public sealed record Result(JsonObject Json, List<(string Source, string Target)> Photos);

    public static Result? Read(string root, ShopInfo info)
    {
        string Page(string name) => File.Exists(Path.Combine(root, name)) ? File.ReadAllText(Path.Combine(root, name)) : "";
        var home = Page("index.html");
        if (Data(root) is not { } data) return null;
        var site = data as JsonObject;
        if ((site?["ps"] ?? data) is not JsonArray list) return null;

        var photos = new List<(string, string)>();
        var products = new JsonArray();
        var ids = new HashSet<string>();
        foreach (var p in list.OfType<JsonObject>())
        {
            string? Get(params string[] keys) => keys.Select(k => p[k] is JsonValue v && v.TryGetValue<string>(out var s) ? s.Trim() : null).FirstOrDefault(s => s?.Length > 0);
            if (Get("title", "name") is not { } name) continue;
            var id = Get("id") ?? "";
            var photo = new[] { Get("img"), $"images/{id}-lg.webp", $"images/{id}.jpg", $"images/{id}.webp" }.OfType<string>().FirstOrDefault(f => Safe(f) && File.Exists(Path.Combine(root, f)));
            if (photo is null) continue;
            var slug = ShopReader.Slug(name);
            for (var (unique, n) = (slug = slug.Length == 0 ? "item" : slug, 2); !ids.Add(slug); n++) slug = $"{unique}-{n}";
            var target = $"photos/{slug}{Path.GetExtension(photo).ToLowerInvariant()}";
            photos.Add((photo, target));
            products.Add(new JsonObject { ["id"] = slug, ["name"] = name, ["type"] = Get("cat"), ["photos"] = new JsonArray(target), ["post"] = Get("src", "post") });
        }
        if (products.Count == 0) return null;

        string? Text(string key) => site?[key] is JsonValue v && v.TryGetValue<string>(out var s) && s.Trim().Length > 0 ? s.Trim() : null;
        string? First(string text, string pattern) => Regex.Match(text, pattern, RegexOptions.Singleline) is { Success: true } m ? Plain(m.Groups[1].Value) : null;
        // Four colours in data.js (paper, ink, accent, tint), or variables in the page or its style sheet.
        var colours = Text("palette")?.Split(' ') ?? [];
        var styles = First(home, "<body[^>]*style=\"([^\"]*)\"") ?? "";
        styles += Page("style.css");
        string? Colour(params string[] names) => names.Select(n => Regex.Match(styles, $@"--{n}:\s*(#[0-9a-fA-F]{{3,6}})\b") is { Success: true } m ? m.Groups[1].Value : null).FirstOrDefault(c => c is not null);
        var phones = (site?["phones"] as JsonArray)?.OfType<JsonObject>().ToList() ?? [];
        var whatsapp = phones.Find(p => p["wa"]?.GetValueKind() == JsonValueKind.True)?["number"]?.ToString();
        var sector = $"{Text("sector")} {info.Name} {Regex.Match(home, "<title>(.*?)</title>").Groups[1].Value}".ToLowerInvariant();
        var policy = Text("policy");

        return new(new JsonObject
        {
            ["name"] = Text("name") ?? info.Name,
            ["look"] = Regex.IsMatch(sector, "sport|shoe|sneaker|street|menswear|fitness|gym") ? "bold" : Regex.IsMatch(sector, "kid|baby|gift|handmade|toy|candle|craft") ? "soft" : "clean",
            ["colors"] = new JsonObject { ["main"] = colours.ElementAtOrDefault(2) ?? Colour("accent", "ink"), ["background"] = colours.ElementAtOrDefault(0) ?? Colour("bg", "paper") },
            ["sells"] = Text("sector"),
            ["tagline"] = Text("headline") ?? First(home, "<h1[^>]*>(.*?)</h1>"),
            ["about"] = Text("lead") ?? First(home, "<meta name=\"description\" content=\"([^\"]*)\""),
            ["address"] = Text("location") is null || Text("location") == Text("place") ? null : Text("place"), ["city"] = Text("location") ?? Text("place"),
            ["instagram"] = info.Instagram, ["whatsapp"] = whatsapp ?? info.WhatsApp, ["phone"] = phones.FirstOrDefault()?["phone"]?.ToString() ?? info.Phone,
            ["delivery"] = policy is not null && policy.Contains("eliver") ? Regex.Split(policy, @"(?<=\.)\s+").FirstOrDefault(s => s.Contains("eliver"))?.TrimEnd('.') : null,
            ["products"] = products,
        }, photos);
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

    static bool Safe(string path) => ShopReader.IsImage(path) && !path.Contains("..") && !Path.IsPathRooted(path);
    static string? Plain(string html) => Regex.Replace(WebUtility.HtmlDecode(Regex.Replace(html, "<[^>]+>", " ")), @"\s+", " ").Trim() is { Length: > 0 } text ? text : null;
}
