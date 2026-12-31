using System.IO.Compression;
using System.Net.Security;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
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
        var log = services.GetRequiredService<ILogger<Program>>();

        // ---- The list ----
        api.MapGet("/shops", () => Results.Json(new
        {
            message = shops.Message,
            shops = shops.All().OrderByDescending(s => s.Added).ThenBy(s => s.Slug, StringComparer.Ordinal).Select(s =>
            {
                var (total, latest) = visits.For(s.Slug);
                var sent = orders.Count(s.Slug);
                return new
                {
                    s.Slug, s.Info.Name, s.Info.Kind, s.Repo, s.Info.Instagram, s.Info.WhatsApp, s.Info.Phone, s.Info.City, s.Info.Photo, s.Info.Products,
                    s.Info.Followers, s.Info.Personal, idea = s.Info.Domain, warnings = s.Info.Notes, s.Status, s.Notes, s.Message, s.Added, s.Updated, s.Edited, s.Sent,
                    s.Real, s.Paused, s.Domain, version = s.Folder[(s.Folder.LastIndexOf('.') + 1)..], broken = shops.Broken(s.Slug), visits = total, latest,
                    orders = sent.Total, waiting = sent.Open,
                };
            }),
        }));

        api.MapPost("/shops/{slug}", (string slug, ShopChange body) =>
        {
            if (body.Status is not null && !ShopCatalog.Statuses.Contains(body.Status) || body.Notes?.Length > 4000 || body.Message?.Length > 4000)
                return Problem("This text is too long.");
            var found = shops.Change(slug, s =>
            {
                if (body.Status is not null && body.Status != s.Status)
                {
                    if (body.Status == "sent") s.Sent = DateTimeOffset.UtcNow;
                    else if (body.Status == "new") s.Sent = null;    // it was not sent after all
                    s.Status = body.Status;
                }
                if (body.Notes is not null) s.Notes = body.Notes.Trim() is { Length: > 0 } notes ? notes : null;
                if (body.Message is not null) s.Message = body.Message.Trim() is { Length: > 0 } message ? message : null;
            });
            return found ? Results.Json(new { ok = true }) : Problem("This shop no longer exists. Refresh the page.", 404);
        });

        api.MapPost("/delete", (Names body) =>
        {
            if (body.Slugs is not { Length: > 0 }) return Problem("Choose at least one shop.");
            // A client's website can't be deleted by one wrong click.
            if (shops.All().Find(s => s.Real && body.Slugs.Contains(s.Slug)) is { } real) return Problem($"{real.Info.Name} is a real website. Open Edit, then Website, and switch it back to a demo before you delete it.");
            var count = shops.Delete(body.Slugs);
            visits.Forget(body.Slugs);
            orders.Forget(body.Slugs);
            return Results.Json(new { count });
        });

        api.MapPost("/message", (Message body) =>
        {
            if (body.Text?.Length > 4000) return Problem("This text is too long.");
            shops.SetMessage(string.IsNullOrWhiteSpace(body.Text) ? null : body.Text.Trim());
            return Results.Json(new { ok = true });
        });

        api.MapPost("/new", (NewShop body) => Done(shops.Create(body.Name, body.Slug, body.Look)));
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
            return Done(body.Real is { } real ? shops.SetReal(slug, real) : null);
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

        // A copy of the whole website. The folder in it can also be put on GitHub and added again. The file is made
        // completely before it is sent, and disappears when it is sent.
        one.MapGet("/copy", (string slug) =>
        {
            var root = shops.Live(slug)?.Root;
            if (root is null) return Problem("The files of this website are missing.", 404);
            var temp = new FileStream(Path.Combine(shops.Root, $"download-{Guid.NewGuid():N}.zip"), FileMode.CreateNew, FileAccess.ReadWrite, FileShare.None, 128 * 1024, FileOptions.DeleteOnClose);
            try
            {
                using (var zip = new ZipArchive(temp, ZipArchiveMode.Create, true))
                    foreach (var file in Directory.EnumerateFiles(root, "*", SearchOption.AllDirectories))
                    {
                        var name = Path.GetRelativePath(root, file).Replace('\\', '/');
                        if (!name.StartsWith("history/")) zip.CreateEntryFromFile(file, $"{slug}/{name}", ShopReader.IsImage(name) ? CompressionLevel.NoCompression : CompressionLevel.Optimal);
                    }
                temp.Position = 0;
                return Results.File(temp, "application/zip", $"{slug}.zip");
            }
            catch { temp.Dispose(); throw; }
        });

        // The date this website's own certificate ends, so a renewal that stopped working is noticed in time.
        api.MapGet("/certificate", async (HttpContext ctx) =>
        {
            if (!ctx.Request.IsHttps) return Results.Json(new { until = (DateTime?)null });
            try
            {
                using var stop = new CancellationTokenSource(TimeSpan.FromSeconds(5));
                using var tcp = new System.Net.Sockets.TcpClient();
                await tcp.ConnectAsync("127.0.0.1", ctx.Request.Host.Port ?? 443, stop.Token);
                using var ssl = new SslStream(tcp.GetStream(), false, (_, _, _, _) => true);
                await ssl.AuthenticateAsClientAsync(new SslClientAuthenticationOptions { TargetHost = ctx.Request.Host.Host }, stop.Token);
                return Results.Json(new { until = (ssl.RemoteCertificate as X509Certificate2)?.NotAfter.ToUniversalTime() });
            }
            catch (Exception e) when (e is IOException or System.Net.Sockets.SocketException or OperationCanceledException or System.Security.Authentication.AuthenticationException)
            {
                return Results.Json(new { until = (DateTime?)null });
            }
        });
    }

    record ShopChange(string? Status, string? Notes, string? Message);
    record Names(string[]? Slugs);
    record Message(string? Text);
    record NewShop(string? Name, string? Slug, string? Look);
    record Source(string? Repo, string? Only, bool Restore, bool Replace, bool All);
    record SiteState(bool? Real, bool? Paused);
    record Login(string? Username, bool Remove);
    record DomainChange(string? Domain, bool Connect, bool Remove);
}
