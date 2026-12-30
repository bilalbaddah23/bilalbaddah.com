using System.Collections.Concurrent;
using System.IO.Compression;
using System.Security.Cryptography;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Authentication;
using Microsoft.Extensions.Primitives;
using Microsoft.Net.Http.Headers;

// The files of the shared shop design (Shop/), compressed once and kept in memory.
sealed class ShopDesign(string folder, bool development)
{
    public sealed record Asset(byte[] Plain, byte[]? Brotli, string Type, string Version, DateTime Changed);
    readonly ConcurrentDictionary<string, Asset> files = new();
    static readonly Regex safe = new("^(fonts/)?[a-z0-9-]+\\.(css|js|woff2|html)$");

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

    public string Template => Encoding.UTF8.GetString(Get("page.html")!.Plain);
}

// Serves the shops at /shop-name/. Everyone can open them; nothing here can reach the dashboard.
sealed class ShopSite(ShopCatalog catalog, ShopDesign design, Visits visits)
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
        var path = ctx.Request.Path.Value ?? "/";
        var end = path.IndexOf('/', 1);
        var name = end < 0 ? path[1..] : path[1..end];
        if (name.Length is < 2 or > 60 || catalog.Live(name.ToLowerInvariant()) is not { } shop) return false;

        var res = ctx.Response;
        var origin = $"{ctx.Request.Scheme}://{ctx.Request.Host}";
        // Shops share the address with the dashboard, so their scripts may only talk to their own folder.
        res.Headers.ContentSecurityPolicy = shop.Data is null
            ? $"default-src 'self' data: blob: https:; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https:; connect-src {origin}/{shop.Slug}/; object-src 'none'; worker-src 'none'; base-uri 'self'; form-action 'self' https:; frame-ancestors 'self'"
            : "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'";
        res.Headers.Remove("Cross-Origin-Opener-Policy");
        res.Headers["X-Robots-Tag"] = "noindex";

        if (!HttpMethods.IsGet(ctx.Request.Method) && !HttpMethods.IsHead(ctx.Request.Method))
        {
            res.Headers.Allow = "GET, HEAD";
            res.StatusCode = 405;
            return true;
        }
        if (end < 0 || name != shop.Slug)
        {
            res.Redirect($"/{shop.Slug}{(end < 0 ? "/" : new PathString(path[end..]).ToUriComponent())}{ctx.Request.QueryString}");
            return true;
        }
        var rest = path[(end + 1)..];
        if (shop.Data is null) await ServePages(ctx, shop, rest);
        else if (rest.StartsWith("_/")) await ServeDesign(ctx, shop, rest[2..]);
        else if (ShopReader.IsImage(rest)) await ServeFile(ctx, shop, rest);
        else await ServeShop(ctx, shop, rest, origin);
        return true;
    }

    // ---- Shops made of ready-made pages ----
    async Task ServePages(HttpContext ctx, LiveShop shop, string rest)
    {
        if (rest.Length == 0 || rest.EndsWith('/')) rest += "index.html";
        else if (Inside(shop.Root, rest) is { } folder && Directory.Exists(folder))
        {
            ctx.Response.Redirect($"/{shop.Slug}/{new PathString("/" + rest).ToUriComponent()[1..]}/{ctx.Request.QueryString}");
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
            string Colour(string key) => Regex.Match(shop.Variables, $"--{key}:(#[0-9a-f]+)").Groups[1].Value;
            ctx.Response.Headers.CacheControl = "public, max-age=3600";
            await Write(ctx, $"<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 64 64\"><rect width=\"64\" height=\"64\" rx=\"14\" fill=\"{Colour("main")}\"/><text x=\"32\" y=\"45\" text-anchor=\"middle\" font-family=\"Arial,sans-serif\" font-weight=\"700\" font-size=\"38\" fill=\"{Colour("on-main")}\">{letter}</text></svg>", "image/svg+xml");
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

    async Task ServeShop(HttpContext ctx, LiveShop shop, string rest, string origin)
    {
        var d = shop.Data!;
        var product = rest.StartsWith("p/") ? Array.Find(d.Products, p => p.Id == rest[2..]) : null;
        var known = product is not null || rest is "" or "shop" or "saved";
        // The title, text and photo that WhatsApp and Instagram show when someone shares the link.
        var place = d.City is null ? "" : " in " + d.City;
        var title = product is not null ? $"{product.Name} | {d.Name}" : rest == "" && d.Sells is not null ? $"{d.Name} | {d.Sells}{place}" : d.Name;
        var text = product?.Text ?? d.Tagline ?? d.About ?? (d.Sells is null ? d.Name : $"{d.Sells}{place}");
        if (text.Length > 200) text = text[..197].TrimEnd() + "…";
        var photo = product?.Photos[0].Src ?? d.Hero?.Src ?? d.Products.FirstOrDefault()?.Photos[0].Src ?? d.Logo;
        var root = $"/{shop.Slug}/";
        var background = Regex.Match(shop.Variables, "--bg:(#[0-9a-f]+)").Groups[1].Value;
        var contact = d.WhatsApp is not null ? $"<a href=\"https://wa.me/{d.WhatsApp}\">WhatsApp</a>" : d.Instagram is not null ? $"<a href=\"https://www.instagram.com/{E(d.Instagram)}/\">Instagram</a>" : "";
        string V(string file) => $"{root}_/{file}?v={design.Get(file)!.Version}";
        var fields = new Dictionary<string, string>
        {
            ["look"] = d.Look, ["base"] = root, ["version"] = shop.Version, ["vars"] = shop.Variables, ["bg"] = background,
            ["title"] = E(title), ["name"] = E(d.Name), ["text"] = E(text), ["url"] = E(origin + root + (known ? rest : "")),
            ["image"] = photo is null ? "" : $"<meta property=\"og:image\" content=\"{E(origin + root + string.Join('/', photo.Split('/').Select(Uri.EscapeDataString)))}\">",
            ["css"] = V("shop.css"), ["style"] = V(d.Look + ".css"), ["js"] = V("shop.js"), ["contact"] = contact, ["data"] = shop.Json,
        };
        if (known) await visits.Count(ctx, shop.Slug); else ctx.Response.StatusCode = 404;
        ctx.Response.Headers.CacheControl = "no-cache";
        await Write(ctx, Regex.Replace(design.Template, @"\{\{(\w+)\}\}", m => fields.GetValueOrDefault(m.Groups[1].Value, "")), "text/html; charset=utf-8");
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
