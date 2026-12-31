using System.Security.Claims;
using System.Text.Json;
using Microsoft.AspNetCore.Mvc;

// Who may do what. The owner may do everything; a client may only edit their own website.
static class Access
{
    public const string Owner = "owner";
    public static bool IsOwner(ClaimsPrincipal who) => who.HasClaim("role", Owner);
    public static string? ShopOf(ClaimsPrincipal who) => who.FindFirstValue("shop");
    public static bool MayEdit(ClaimsPrincipal who, string slug) => IsOwner(who) || ShopOf(who) == slug;
}

// Everything the editor needs for one website. The owner and the client of that website use the same addresses.
static class EditorApi
{
    static readonly string[] looks = ["bold", "soft", "clean"];

    public static void Map(RouteGroupBuilder signedIn, IServiceProvider services)
    {
        var shops = services.GetRequiredService<ShopCatalog>();
        var pages = services.GetRequiredService<ShopSite>();
        var visits = services.GetRequiredService<Visits>();
        var orders = services.GetRequiredService<Orders>();
        var domains = services.GetRequiredService<OwnDomains>();

        var site = signedIn.MapGroup("/site/{slug}");
        site.AddEndpointFilter(async (c, next) =>
        {
            var slug = c.HttpContext.GetRouteValue("slug") as string ?? "";
            if (!Access.MayEdit(c.HttpContext.User, slug)) return Api.Problem("You can't open this website.", 403);
            if (shops.Find(slug) is null) return Api.Problem(ShopCatalog.Gone, 404);
            return await next(c);
        });

        site.MapGet("", (HttpContext ctx, string slug) =>
        {
            var shop = shops.Find(slug)!;
            if (shops.Broken(slug) || shops.Live(slug) is not { } live) throw new FileNotFoundException();
            // On the client's own domain the website is at the top, otherwise in a folder.
            var root = shops.ByHost(ctx.Request.Host.Host) is null ? $"/{slug}/" : "/";
            var file = shop.Editable ? ShopReader.Read(live.Root) : null;
            return Results.Json(new
            {
                slug, shop.Info.Name, shop.Info.Kind, shop.Rev, @base = root, live.Version,
                shop = file?.Data, vars = file?.Variables, styles = looks.ToDictionary(l => l, l => pages.Style(root, l)),
                shop.Real, shop.Paused, shop.Edited, link = shop.Domain is { } domain && domains.Ready(domain) ? $"https://{domain}" : $"{ctx.Request.Scheme}://{ctx.Request.Host}{root.TrimEnd('/')}",
                visits = visits.Recent(slug), orders = orders.Count(slug).Open,
                owner = !Access.IsOwner(ctx.User) ? null : new { shop.Repo, shop.Domain, login = shop.Login?.Username, other = shop.Other is not null, warnings = shop.Info.Notes, shop.Info.Instagram, whatsapp = shop.Info.WhatsApp, idea = shop.Info.Domain },
            }, ShopJson.Page);
        });

        site.MapPost("/save", (string slug, SaveBody body) =>
        {
            try
            {
                if (shops.Save(slug, body.Shop, body.Rev) is { } no) return Results.Json(new { error = no.Text, no.Field, no.Product, no.Conflict }, statusCode: no.Conflict ? 409 : 400);
            }
            catch (InvalidDataException e) { return Api.Problem(e.Message); }
            var shop = shops.Find(slug)!;
            var file = ShopReader.Read(shops.Live(slug)!.Root);
            return Results.Json(new { shop.Rev, shop = file.Data, vars = file.Variables, shop.Edited, warnings = shop.Info.Notes }, ShopJson.Page);
        });

        site.MapPost("/photo", async (HttpContext ctx, string slug) =>
        {
            var shop = shops.Find(slug)!;
            if (!shop.Editable) return Api.Problem(ShopCatalog.NotHere);
            var (photo, problem) = await shops.AddPhoto(shop, ctx.Request.Body, ctx.RequestAborted);
            return problem is null ? Results.Json(photo, ShopJson.Page) : Api.Problem(problem);
        }).WithMetadata(new RequestSizeLimitAttribute(13_000_000));

        // The full set of colours for the preview, made from the two chosen ones.
        site.MapGet("/colours", (string? main, string? background, string? look) =>
            Results.Json(new { vars = Colours.Variables(Colours.Clean(main), Colours.Clean(background), looks.Contains(look) ? look! : "clean") }));

        site.MapGet("/versions", (string slug) => Results.Json(shops.Versions(shops.Find(slug)!), ShopJson.Page));
        site.MapGet("/versions/{id}", (string slug, string id) =>
            shops.Earlier(shops.Find(slug)!, id) is { } data ? Results.Json(data, ShopJson.Page) : Api.Problem("This version no longer exists.", 404));

        site.MapGet("/orders", (string slug) => Results.Json(orders.All(slug), ShopJson.Page));
        site.MapPost("/orders", (string slug, OrderChange body) =>
        {
            orders.Change(slug, all =>
            {
                if (body.Delete) all.RemoveAll(o => o.Code == body.Code);
                else foreach (var order in all.Where(o => o.Code == body.Code)) order.Done = body.Done;
            });
            return Results.Json(new { ok = true });
        });
    }

    record SaveBody(int? Rev, JsonElement Shop);
    record OrderChange(string? Code, bool Done, bool Delete);
}
