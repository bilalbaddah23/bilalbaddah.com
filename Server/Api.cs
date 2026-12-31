using System.Globalization;
using System.Security.Cryptography;
using System.Text.RegularExpressions;

// What only the owner can do: the list of shops, adding and deleting them, and everything around a real website.
static class Api
{
    public static IResult Problem(string text, int status = 400) => Results.Json(new { error = text }, statusCode: status);
    static IResult Done(string? problem) => problem is null ? Results.Json(new { ok = true }) : Problem(problem);

    public static void Map(RouteGroupBuilder api, IServiceProvider services, AdminStore admins)
    {
        var shops = services.GetRequiredService<ShopCatalog>();
        var import = services.GetRequiredService<GitHubImport>();
        var visits = services.GetRequiredService<Visits>();
        var orders = services.GetRequiredService<Orders>();
        var old = services.GetRequiredService<OldSites>();
        var domains = services.GetRequiredService<OwnDomains>();
        var backups = services.GetRequiredService<Backups>();
        var health = services.GetRequiredService<Health>();
        var log = services.GetRequiredService<ILogger<Program>>();

        // ---- The list ----
        api.MapGet("/shops", () => Results.Json(new
        {
            message = shops.Messages.First, again = shops.Messages.Again, problems = health.Problems().Select(p => p.Text), deleted = backups.Gone(),
            shops = shops.All().OrderByDescending(s => s.Added).ThenBy(s => s.Slug, StringComparer.Ordinal).Select(s =>
            {
                var (total, latest) = visits.For(s.Slug);
                var sent = orders.Count(s.Slug);
                return new
                {
                    s.Slug, s.Info.Name, s.Info.Kind, s.Repo, s.Info.Instagram, s.Info.WhatsApp, s.Info.Phone, s.Info.City, s.Info.Photo, s.Info.Products,
                    s.Info.Followers, s.Info.Personal, idea = s.Info.Domain, warnings = s.Info.Notes, s.Status, s.Notes, s.Message, s.Added, s.Updated, s.Edited, s.Sent, s.Again,
                    s.Real, s.Paused, s.Domain, connected = s.Domain is { } own && domains.Ready(own), login = s.Login?.Username, s.Due, backup = s.Real ? backups.Last(s) : null, version = s.Folder[(s.Folder.LastIndexOf('.') + 1)..], broken = shops.Broken(s.Slug), visits = total, latest, week = visits.Week(s.Slug),
                    orders = sent.Total, waiting = sent.Open,
                };
            }),
        }));

        api.MapPost("/shops/{slug}", (string slug, ShopChange body) =>
        {
            if (body.Status is not null && !ShopCatalog.Statuses.Contains(body.Status) || body.Notes?.Length > 4000 || body.Message?.Length > 4000)
                return Problem("This text is too long.");
            DateOnly? due = DateOnly.TryParseExact(body.Due, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var day) ? day : null;
            if (body.Due is { Length: > 0 } && due is null) return Problem("This is not a date.");
            var found = shops.Change(slug, s =>
            {
                if (body.Status is not null && body.Status != s.Status)
                {
                    if (body.Status == "sent") s.Sent = DateTimeOffset.UtcNow;
                    else if (body.Status == "new") s.Sent = null;    // it was not sent after all
                    if (body.Status is "sent" or "new") s.Again = null;
                    s.Status = body.Status;
                }
                if (body.Again is { } again) s.Again = again ? DateTimeOffset.UtcNow : null;
                if (body.Due is not null) s.Due = due;
                if (body.Notes is not null) s.Notes = body.Notes.Trim() is { Length: > 0 } notes ? notes : null;
                if (body.Message is not null) s.Message = body.Message.Trim() is { Length: > 0 } message ? message : null;
            });
            return found ? Results.Json(new { ok = true }) : Problem("This shop no longer exists. Refresh the page.", 404);
        });

        api.MapPost("/delete", (Names body) =>
        {
            if (body.Slugs is not { Length: > 0 }) return Problem("Choose at least one shop.");
            // A client's website can't be deleted together with demos.
            if (shops.All().Find(s => s.Real && body.Slugs.Contains(s.Slug)) is { } real) return Problem($"{real.Info.Name} is a real website. Delete it on the page Real websites.");
            var count = shops.Delete(body.Slugs);
            visits.Forget(body.Slugs);
            orders.Forget(body.Slugs);
            return Results.Json(new { count });
        });

        api.MapPost("/message", (Message body) =>
        {
            if (body.Text?.Length > 4000 || body.Again?.Length > 4000) return Problem("This text is too long.");
            static string? Own(string? text) => string.IsNullOrWhiteSpace(text) ? null : text.Trim();
            shops.SetMessages(Own(body.Text), Own(body.Again));
            return Results.Json(new { ok = true });
        });

        api.MapPost("/new", (NewShop body) => Done(shops.Create(body.Name, body.Slug, body.Look) ?? (body.Real ? shops.SetReal(body.Slug!.Trim().ToLowerInvariant(), true) : null)));
        api.MapPost("/import", (Source body) => (body.All ? import.StartAll() : import.Start(body.Repo, body.Only, body.Restore, body.Replace)) is { } problem ? Problem(problem) : Results.Json(import.Current));
        api.MapGet("/import", () => Results.Json(import.Current));

        api.MapGet("/old", () => Results.Json(old.Read()));
        api.MapPost("/old/delete", (Names body) => old.Ask(body.Slugs) is { } problem ? Problem(problem) : Results.Json(old.Read()));

        // ---- One website ----
        var one = api.MapGroup("/manage/{slug}");
        one.AddEndpointFilter(async (c, next) => shops.Find(c.HttpContext.GetRouteValue("slug") as string ?? "") is null ? Problem(ShopCatalog.Gone, 404) : await next(c));

        one.MapPost("", (string slug, SiteState body) =>
        {
            if (body.Paused is { } paused) shops.Change(slug, s => s.Paused = paused);
            return Done(body.Real is { } real ? shops.SetReal(slug, real, body.Prices) : null);
        });
        // A real website is only deleted when its backup is safe. Its domain goes away from IIS too.
        one.MapPost("/delete", (string slug) =>
        {
            var shop = shops.Find(slug)!;
            if (!shop.Real) return Problem("This is not a real website.");
            if (!shops.Broken(slug)) backups.Make(slug);
            if (shop.Domain is { } domain && domains.Known(domain) && domains.Disconnect(domain) is { } problem) return Problem(problem);
            shops.Delete([slug], real: true);
            visits.Forget([slug]);
            orders.Forget([slug]);
            return Results.Json(new { ok = true });
        });
        one.MapPost("/swap", (string slug) => Done(shops.Swap(slug)));
        one.MapPost("/editable", (string slug) => Done(shops.MakeEditable(slug)));

        // The password is shown once. Only its hash is kept.
        one.MapPost("/login", (string slug, Login body) =>
        {
            if (body.Remove) return Done(shops.SetLogin(slug, null));
            var username = body.Username?.Trim() ?? "";
            if (!Regex.IsMatch(username, @"\A[A-Za-z0-9._@+-]{3,60}\z")) return Problem("Use 3 to 60 letters, numbers, dots or dashes for the username.");
            if (admins.Load()?.Matches(username) == true) return Problem("This is your own username. Choose another one for the client.");
            var password = string.Join('-', Enumerable.Range(0, 3).Select(_ => RandomNumberGenerator.GetString("abcdefghjkmnpqrstuvwxyz23456789", 4)));
            if (shops.SetLogin(slug, AdminAccount.Create(username, password)) is { } problem) return Problem(problem);
            log.LogInformation("New sign-in for the client of {Slug}", slug);
            return Results.Json(new { username, password });
        });

        one.MapGet("/domain", async (string slug, bool? check) => Results.Json(await domains.Look(shops.Find(slug)!.Domain, check == true)));
        one.MapPost("/domain", async (string slug, DomainChange body) =>
        {
            var now = shops.Find(slug)!.Domain;
            string? problem;
            if (body.Connect) problem = now is null ? "Write the domain first." : domains.Connect(now);
            else if (body.Remove)
            {
                problem = now is not null && domains.Known(now) ? domains.Disconnect(now) : null;
                problem ??= shops.SetDomain(slug, null);
            }
            else
            {
                var domain = OwnDomains.Clean(body.Domain);
                problem = domain is null || domain.EndsWith("bilalbaddah.com") ? "Write the domain like this: roseboutique.com"
                    : now is not null && now != domain && domains.Known(now) ? $"Remove {now} first." : shops.SetDomain(slug, domain);
            }
            return problem is null ? Results.Json(await domains.Look(shops.Find(slug)?.Domain, !body.Remove)) : Problem(problem);
        });

        // ---- Backups ----
        one.MapGet("/backups", (string slug) => Results.Json(backups.Of(shops.Find(slug)!)));
        one.MapPost("/backups", (string slug) =>
        {
            if (!shops.Find(slug)!.Real) return Problem("Only a real website has backups.");
            backups.Make(slug);
            return Results.Json(backups.Of(shops.Find(slug)!));
        });
        one.MapPost("/backups/{id}", (string slug, string id) => Done(backups.BringBack(shops.Find(slug)!, id)));
        api.MapPost("/deleted/{key}", (string key) => Done(backups.BringBack(key)));
        api.MapPost("/deleted/{key}/forget", (string key) => Done(backups.Forget(key)));

        IResult Zip(IEnumerable<LiveShop> which, string name) => Results.File(backups.Zip(which), "application/zip", name + ".zip");
        one.MapGet("/copy", (string slug) => shops.Live(slug) is { } live ? Zip([live], slug) : Problem("The files of this website are missing.", 404));
        api.MapGet("/copy", () => Zip([.. shops.All().Where(s => s.Real).Select(s => shops.Live(s.Slug)).OfType<LiveShop>()], $"real-websites-{Visits.Day(DateTimeOffset.UtcNow)}"));

        // ---- The server ----
        api.MapGet("/server", () => Results.Json(new
        {
            health.Watched, soon = Health.DaysLeft, certificates = health.Certificates.Select(c => new { host = c.Key, until = c.Value }),
        }));
    }

    record ShopChange(string? Status, string? Notes, string? Message, bool? Again, string? Due);
    record Names(string[]? Slugs);
    record Message(string? Text, string? Again);
    record NewShop(string? Name, string? Slug, string? Look, bool Real);
    record Source(string? Repo, string? Only, bool Restore, bool Replace, bool All);
    record SiteState(bool? Real, bool? Paused, string? Prices);
    record Login(string? Username, bool Remove);
    record DomainChange(string? Domain, bool Connect, bool Remove);
}
