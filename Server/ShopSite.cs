using System.Collections.Concurrent;
using System.IO.Compression;
using System.Security.Cryptography;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Authentication;
using Microsoft.Extensions.Primitives;
using Microsoft.Net.Http.Headers;

// The files of the shared shop design (Shop/), compressed once and kept in memory.
sealed class ShopDesign(string folder, bool development)
{
    public sealed record Asset(byte[] Plain, byte[]? Brotli, string Type, string Version, DateTime Changed);
    readonly ConcurrentDictionary<string, Asset> files = new();
    static readonly Regex safe = new(@"\A(fonts/)?[a-z0-9-]+\.(css|js|woff2|html)\z");

    public Asset? Get(string name)
    {
        if (!safe.IsMatch(name)) return null;
        if (files.TryGetValue(name, out var known) && !development) return known;
        var path = Path.Combine(folder, name);
        if (!File.Exists(path)) return null;
        var changed = File.GetLastWriteTimeUtc(path);
        if (known?.Changed == changed) return known;
        var plain = File.ReadAllBytes(path);
        byte[]? small = null;
        if (!name.EndsWith(".woff2"))
        {
            using var stream = new MemoryStream();
            using (var brotli = new BrotliStream(stream, CompressionLevel.SmallestSize, true)) brotli.Write(plain);
            small = stream.ToArray();
        }
        return files[name] = new(plain, small, ShopSite.TypeOf(name)!, Convert.ToHexString(SHA256.HashData(plain))[..10].ToLowerInvariant(), changed);
    }

    public string Text(string name) => Encoding.UTF8.GetString(Get(name)!.Plain);
}

// Serves the shops at /shop-name/, or at the top of the client's own domain. Everyone can open them; nothing here
// can reach the dashboard.
sealed class ShopSite(ShopCatalog catalog, ShopDesign design, Visits visits, Orders orders, OwnDomains domains)
{
    static readonly Dictionary<string, string> types = new(StringComparer.OrdinalIgnoreCase)
    {
        [".html"] = "text/html; charset=utf-8", [".css"] = "text/css; charset=utf-8", [".js"] = "text/javascript; charset=utf-8", [".mjs"] = "text/javascript; charset=utf-8",
        [".json"] = "application/json; charset=utf-8", [".svg"] = "image/svg+xml", [".png"] = "image/png", [".jpg"] = "image/jpeg", [".jpeg"] = "image/jpeg",
        [".webp"] = "image/webp", [".avif"] = "image/avif", [".gif"] = "image/gif", [".ico"] = "image/x-icon", [".woff2"] = "font/woff2", [".woff"] = "font/woff",
        [".ttf"] = "font/ttf", [".otf"] = "font/otf", [".txt"] = "text/plain; charset=utf-8", [".xml"] = "application/xml", [".webmanifest"] = "application/manifest+json",
        [".mp4"] = "video/mp4", [".webm"] = "video/webm", [".mp3"] = "audio/mpeg", [".pdf"] = "application/pdf",
    };
    public static string? TypeOf(string path) => types.GetValueOrDefault(Path.GetExtension(path));
    static string E(string? s) => HtmlEncoder.Default.Encode(s ?? "");

    public async Task<bool> TryServe(HttpContext ctx)
    {
        var (req, res) = (ctx.Request, ctx.Response);
        var path = req.Path.Value ?? "/";
        string root = "/", rest = path[1..];
        var moved = false;
        if (catalog.ByHost(req.Host.Host) is not { } shop)
        {
            var end = path.IndexOf('/', 1);
            var name = end < 0 ? rest : path[1..end];
            if (name.Length is < 2 or > 60 || catalog.Live(name.ToLowerInvariant()) is not { } found) return false;
            shop = found;
            root = $"/{shop.Slug}/";
            rest = end < 0 ? "" : path[(end + 1)..];
            moved = end < 0 || name != shop.Slug;
        }

        var origin = $"{req.Scheme}://{req.Host}";
        // Shops share the address with the dashboard, so a page may only use and talk to its own folder.
        var own = origin + root;
        res.Headers.ContentSecurityPolicy = shop.Data is null
            ? $"default-src 'self' data: blob: https:; script-src {own} 'unsafe-inline'; style-src 'self' 'unsafe-inline' https:; connect-src {own}; frame-src 'none'; object-src 'none'; worker-src 'none'; base-uri 'self'; form-action 'self' https:; frame-ancestors 'self'"
            : $"default-src 'none'; script-src {own}_/; style-src {own}_/ 'unsafe-inline'; img-src {own} data:; font-src {own}_/; connect-src {own}order; base-uri 'none'; form-action 'none'; frame-ancestors 'self'";
        // Ready-made pages have their own scripts. One of them could open a page that has no rules, for example an error
        // page that Windows makes itself, and use the dashboard from there. So they get no frames and no hold on a new window.
        if (shop.Data is null) res.Headers["Cross-Origin-Opener-Policy"] = "same-origin"; else res.Headers.Remove("Cross-Origin-Opener-Policy");
        if (!shop.Shop.Real || shop.Shop.Paused) res.Headers["X-Robots-Tag"] = "noindex";

        if (HttpMethods.IsPost(req.Method) && rest == "order" && shop.Data is not null && !shop.Shop.Paused) { await TakeOrder(ctx, shop, origin); return true; }
        if (!HttpMethods.IsGet(req.Method) && !HttpMethods.IsHead(req.Method))
        {
            res.Headers.Allow = "GET, HEAD";
            res.StatusCode = 405;
            return true;
        }
        if (moved) { res.Redirect(root + Encoded(rest) + req.QueryString); return true; }

        if (shop.Data is not null && rest.StartsWith("_/")) { await ServeDesign(ctx, shop, rest[2..]); return true; }
        if (shop.Data is not null && ShopReader.IsImage(rest)) { await ServeFile(ctx, shop, rest); return true; }
        // The editor shows this page beside its form, also when visitors can't see it.
        var edit = req.Query.ContainsKey("edit") && shop.Data is not null && (await ctx.AuthenticateAsync()).Principal is { } who && Access.MayEdit(who, shop.Slug);
        if (shop.Shop.Paused && !edit) await ServePaused(ctx, shop);
        else if (shop.Data is null) await ServePages(ctx, shop, root, rest);
        else if (!edit && root != "/" && shop.Shop.Domain is { } domain && domains.Ready(domain)) res.Redirect($"https://{domain}/{Encoded(rest)}{req.QueryString}");
        else if (root == "/" && rest is "robots.txt" or "sitemap.xml") await ServeForRobots(ctx, shop, rest, origin);
        else await ServeShop(ctx, shop, root, rest, origin, edit);
        return true;
    }

    static string Encoded(string path) => new PathString("/" + path).ToUriComponent()[1..];
    static string Encoded(Photo photo) => string.Join('/', photo.Src.Split('/').Select(Uri.EscapeDataString));

    async Task ServePaused(HttpContext ctx, LiveShop shop)
    {
        var info = shop.Shop.Info;
        var fields = new Dictionary<string, string>
        {
            ["vars"] = shop.Variables.Length > 0 ? shop.Variables : Colours.Variables(null, null, "clean"), ["name"] = E(info.Name),
            ["whatsapp"] = info.WhatsApp is null ? "" : $"<a href=\"https://wa.me/{info.WhatsApp}\">WhatsApp</a>",
            ["instagram"] = info.Instagram is null ? "" : $"<a href=\"https://www.instagram.com/{E(info.Instagram)}/\">Instagram</a>",
        };
        ctx.Response.StatusCode = 503;
        ctx.Response.Headers.RetryAfter = "86400";
        ctx.Response.Headers.CacheControl = "no-store";
        await Write(ctx, Fill(design.Text("paused.html"), fields), "text/html; charset=utf-8");
    }

    async Task TakeOrder(HttpContext ctx, LiveShop shop, string origin)
    {
        var from = ctx.Request.Headers.Origin.ToString();
        if (from.Length > 0 && !from.Equals(origin, StringComparison.OrdinalIgnoreCase) || ctx.Request.ContentLength is null or > 30_000) { ctx.Response.StatusCode = 400; return; }
        try
        {
            using var body = new StreamReader(ctx.Request.Body);
            using var json = ShopJson.Parse(await body.ReadToEndAsync(ctx.RequestAborted));
            var known = (await ctx.AuthenticateAsync()).Succeeded;
            ctx.Response.StatusCode = orders.Add(shop, json.RootElement, Attempts.From(ctx), known);
        }
        catch (JsonException) { ctx.Response.StatusCode = 400; }
    }

    // Only on a client's own domain, for a real website: Google finds every product through the site map.
    static async Task ServeForRobots(HttpContext ctx, LiveShop shop, string name, string origin)
    {
        if (!shop.Shop.Real) { await NotFound(ctx); return; }
        ctx.Response.Headers.CacheControl = "public, max-age=3600";
        if (name == "robots.txt") { await Write(ctx, $"User-agent: *\nDisallow: /admin\nSitemap: {origin}/sitemap.xml\n", "text/plain; charset=utf-8"); return; }
        var pages = new[] { "", "shop" }.Concat(shop.Data!.Products.Select(p => "p/" + p.Id));
        await Write(ctx, $"<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<urlset xmlns=\"http://www.sitemaps.org/schemas/sitemap/0.9\">\n{string.Concat(pages.Select(p => $"<url><loc>{E(origin)}/{p}</loc><lastmod>{shop.Shop.Changed.UtcDateTime:yyyy-MM-dd}</lastmod></url>\n"))}</urlset>", "application/xml");
    }

    // ---- Shops made of ready-made pages ----
    async Task ServePages(HttpContext ctx, LiveShop shop, string root, string rest)
    {
        if (rest.Length == 0 || rest.EndsWith('/')) rest += "index.html";
        else if (Inside(shop.Root, rest) is { } folder && Directory.Exists(folder))
        {
            ctx.Response.Redirect($"{root}{Encoded(rest)}/{ctx.Request.QueryString}");
            return;
        }
        else if (!Path.HasExtension(rest)) rest += ".html";
        await ServeFile(ctx, shop, rest);
    }

    static string? Inside(string root, string relative)
    {
        if (relative.Split('/').Any(p => p.Length == 0 || p.StartsWith('.') || p.EndsWith('.') || p.EndsWith(' ') || p.AsSpan().IndexOfAny("\\:*?\"<>|") >= 0)) return null;
        var full = Path.GetFullPath(Path.Combine(root, relative));
        return full.StartsWith(root + Path.DirectorySeparatorChar, StringComparison.Ordinal) ? full : null;
    }

    async Task ServeFile(HttpContext ctx, LiveShop shop, string rest)
    {
        var file = Inside(shop.Root, rest) is { } full && TypeOf(full) is not null ? new FileInfo(full) : null;
        if (file is not { Exists: true }) { await NotFound(ctx); return; }
        var type = TypeOf(file.FullName)!;
        var html = type.StartsWith("text/html");
        ctx.Response.Headers.CacheControl = html || type.StartsWith("text/") ? "no-cache" : ctx.Request.Query.ContainsKey("v") ? "public, max-age=31536000, immutable" : "public, max-age=3600";
        if (html) await visits.Count(ctx, shop.Slug);
        await TypedResults.PhysicalFile(file.FullName, type, lastModified: file.LastWriteTimeUtc,
            entityTag: new EntityTagHeaderValue($"\"{file.Length:x}-{file.LastWriteTimeUtc.Ticks:x}\""), enableRangeProcessing: true).ExecuteAsync(ctx);
    }

    // ---- Shops made of shop.json and photos ----
    async Task ServeDesign(HttpContext ctx, LiveShop shop, string name)
    {
        if (name == "icon.svg")
        {
            var letter = E(shop.Data!.Name[..1].ToUpperInvariant());
            ctx.Response.Headers.CacheControl = "public, max-age=3600";
            await Write(ctx, $"<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 64 64\"><rect width=\"64\" height=\"64\" rx=\"14\" fill=\"{Colour(shop, "main")}\"/><text x=\"32\" y=\"45\" text-anchor=\"middle\" font-family=\"Arial,sans-serif\" font-weight=\"700\" font-size=\"38\" fill=\"{Colour(shop, "on-main")}\">{letter}</text></svg>", "image/svg+xml");
            return;
        }
        if (name.EndsWith(".html") || design.Get(name) is not { } asset) { await NotFound(ctx); return; }
        var h = ctx.Response.Headers;
        h.ETag = $"\"{asset.Version}\"";
        h.Vary = "Accept-Encoding";
        h.CacheControl = ctx.Request.Query.ContainsKey("v") || name.StartsWith("fonts/") ? "public, max-age=31536000, immutable" : "no-cache";
        if (ctx.Request.Headers.IfNoneMatch.ToString().Contains(asset.Version)) { ctx.Response.StatusCode = 304; return; }
        var brotli = asset.Brotli is not null && ctx.Request.Headers.AcceptEncoding.ToString().Contains("br");
        if (brotli) h.ContentEncoding = "br";
        var body = brotli ? asset.Brotli! : asset.Plain;
        ctx.Response.ContentType = asset.Type;
        ctx.Response.ContentLength = body.Length;
        if (!HttpMethods.IsHead(ctx.Request.Method)) await ctx.Response.Body.WriteAsync(body);
    }

    async Task ServeShop(HttpContext ctx, LiveShop shop, string root, string rest, string origin, bool edit)
    {
        var d = shop.Data!;
        var real = shop.Shop.Real;
        var product = rest.StartsWith("p/") ? Array.Find(d.Products, p => p.Id == rest[2..]) : null;
        var known = product is not null || rest is "" or "shop" or "saved";
        // The title, text and photo that WhatsApp and Instagram show when someone shares the link.
        var place = d.City is null ? "" : " in " + d.City;
        var title = product is not null ? $"{product.Name} | {d.Name}" : rest == "" && d.Sells is not null ? $"{d.Name} | {d.Sells}{place}" : d.Name;
        var text = product?.Text ?? d.Tagline ?? d.About ?? (d.Sells is null ? d.Name : $"{d.Sells}{place}");
        if (text.Length > 200) text = text[..197].TrimEnd() + "…";
        var photo = product?.Photos[0] ?? d.Hero ?? d.Products.FirstOrDefault()?.Photos[0] ?? d.Logo;
        // A website with its own domain has one main address, also while it is still reachable at the old one.
        var home = shop.Shop.Domain is { } domain && domains.Ready(domain) ? $"https://{domain}/" : origin + root;
        var url = home + (known ? rest : "");
        var contact = d.Whatsapp is not null ? $"<a href=\"https://wa.me/{d.Whatsapp}\">WhatsApp</a>" : d.Instagram is not null ? $"<a href=\"https://www.instagram.com/{E(d.Instagram)}/\">Instagram</a>" : "";
        var fields = new Dictionary<string, string>
        {
            ["look"] = d.Look, ["base"] = root, ["version"] = shop.Version, ["vars"] = shop.Variables, ["bg"] = Colour(shop, "bg"), ["mode"] = (real ? " data-real" : "") + (edit ? " data-edit" : ""),
            ["title"] = E(title), ["name"] = E(d.Name), ["text"] = E(text), ["url"] = E(url),
            ["robots"] = real ? $"<link rel=\"canonical\" href=\"{E(url)}\">" : "<meta name=\"robots\" content=\"noindex\">",
            ["image"] = photo is null ? "" : $"<meta property=\"og:image\" content=\"{E(home + Encoded(photo))}\">",
            ["css"] = Style(root, "shop"), ["style"] = Style(root, d.Look), ["js"] = Address(root, "shop.js"), ["contact"] = contact, ["data"] = shop.Json,
            ["edit"] = edit ? $"<script src=\"{Address(root, "edit.js")}\" defer></script>\n" : "",
            ["facts"] = real && known ? $"<script type=\"application/ld+json\">{Facts(d, product, home).ToJsonString(ShopJson.Page)}</script>\n" : "",
        };
        if (known) await visits.Count(ctx, shop.Slug); else ctx.Response.StatusCode = 404;
        ctx.Response.Headers.CacheControl = edit ? "no-store" : "no-cache";
        await Write(ctx, Fill(design.Text("page.html"), fields), "text/html; charset=utf-8");
    }

    string Address(string root, string file) => $"{root}_/{file}?v={design.Get(file)!.Version}";
    public string Style(string root, string look) => Address(root, look + ".css");
    static string Colour(LiveShop shop, string key) => Regex.Match(shop.Variables, $"--{key}:(#[0-9a-f]+)").Groups[1].Value;
    static string Fill(string template, Dictionary<string, string> fields) => Regex.Replace(template, @"\{\{(\w+)\}\}", m => fields.GetValueOrDefault(m.Groups[1].Value, ""));

    // What Google shows beside a search result: the shop, or the price of a product and whether it is available.
    static JsonObject Facts(ShopData d, Product? p, string home)
    {
        if (p is null)
            return new()
            {
                ["@context"] = "https://schema.org", ["@type"] = "Store", ["name"] = d.Name, ["url"] = home, ["description"] = d.About ?? d.Tagline,
                ["image"] = (d.Hero ?? d.Logo ?? d.Products.FirstOrDefault()?.Photos[0]) is { } photo ? home + Encoded(photo) : null, ["telephone"] = d.Phone ?? (d.Whatsapp is null ? null : "+" + d.Whatsapp),
                ["address"] = d.City is null && d.Address is null ? null : new JsonObject { ["@type"] = "PostalAddress", ["streetAddress"] = d.Address, ["addressLocality"] = d.City },
                ["sameAs"] = new JsonArray([.. new[] { d.Instagram is null ? null : $"https://www.instagram.com/{d.Instagram}/", d.Facebook, d.Tiktok is null ? null : $"https://www.tiktok.com/@{d.Tiktok}" }.OfType<string>().Select(l => (JsonNode)l)]),
            };
        return new()
        {
            ["@context"] = "https://schema.org", ["@type"] = "Product", ["name"] = p.Name, ["description"] = p.Text, ["sku"] = p.Id,
            ["image"] = new JsonArray([.. p.Photos.Select(f => (JsonNode)(home + Encoded(f)))]), ["brand"] = new JsonObject { ["@type"] = "Brand", ["name"] = d.Name },
            ["offers"] = p.Price is null ? null : new JsonObject
            {
                ["@type"] = "Offer", ["url"] = $"{home}p/{p.Id}", ["price"] = p.Price, ["priceCurrency"] = d.Currency,
                ["availability"] = p.SoldOut is true ? "https://schema.org/OutOfStock" : "https://schema.org/InStock",
            },
        };
    }

    static async Task Write(HttpContext ctx, string text, string type)
    {
        ctx.Response.ContentType = type;
        var body = Encoding.UTF8.GetBytes(text);
        if (HttpMethods.IsHead(ctx.Request.Method)) ctx.Response.ContentLength = body.Length;
        else await ctx.Response.Body.WriteAsync(body);
    }

    static Task NotFound(HttpContext ctx)
    {
        ctx.Response.StatusCode = 404;
        return Write(ctx, "Not found", "text/plain; charset=utf-8");
    }
}
