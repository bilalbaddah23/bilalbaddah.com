using System.Net.Security;
using System.Security.Claims;
using System.Security.Cryptography.X509Certificates;
using System.Text.RegularExpressions;
using System.Threading.RateLimiting;
using Microsoft.AspNetCore.Antiforgery;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.DataProtection;

// Two command-line modes besides the website itself:
//   --set-admin [username]   creates or resets the dashboard account
//   --server-helper ...      lists and deletes old IIS websites (a scheduled task on the server, see ServerHelper.cs)
if (args is ["--server-helper", .. var helperArgs]) return ServerHelper.Run(helperArgs);
var setup = args.Length > 0 && args[0] == "--set-admin";
var builder = WebApplication.CreateBuilder(setup ? [] : args);
var root = builder.Environment.ContentRootPath;
string Folder(string setting, params string[] standard) => Path.GetFullPath(builder.Configuration[setting] ?? Path.Combine([root, .. standard]));
var dataDir = Folder("Portfolio:DataPath", "App_Data");
var admins = new AdminStore(Path.Combine(dataDir, "admin.json"));
if (setup) return AdminSetup.Run(admins, args.Length > 1 ? args[1] : null);

var keys = builder.Services.AddDataProtection()
    .SetApplicationName("bilalbaddah.com")
    .PersistKeysToFileSystem(new DirectoryInfo(Path.Combine(dataDir, "keys")));
if (OperatingSystem.IsWindows()) keys.ProtectKeysWithDpapi(protectToLocalMachine: true);

builder.Services.AddAuthentication(CookieAuthenticationDefaults.AuthenticationScheme).AddCookie(o =>
{
    o.Cookie.Name = "bb_admin";
    o.Cookie.Path = "/";
    o.Cookie.HttpOnly = true;
    o.Cookie.SameSite = SameSiteMode.Lax;
    o.Cookie.SecurePolicy = CookieSecurePolicy.SameAsRequest;
    o.ExpireTimeSpan = TimeSpan.FromHours(12);
    o.SlidingExpiration = true;
    o.LoginPath = "/admin/login";
    o.Events.OnRedirectToLogin = c =>
    {
        if (c.Request.Path.StartsWithSegments("/admin/api")) c.Response.StatusCode = 401;
        else c.Response.Redirect("/admin/login");
        return Task.CompletedTask;
    };
    o.Events.OnRedirectToAccessDenied = c => { c.Response.StatusCode = 403; return Task.CompletedTask; };
    // A password change or reset gives the account a new stamp, which signs out every older session.
    o.Events.OnValidatePrincipal = async c =>
    {
        var account = admins.Load();
        if (account is null || !account.Matches(c.Principal?.Identity?.Name) || c.Principal?.FindFirstValue("stamp") != account.Stamp)
        {
            c.RejectPrincipal();
            await c.HttpContext.SignOutAsync();
        }
    };
});
builder.Services.AddAuthorization();
builder.Services.AddAntiforgery(o =>
{
    o.HeaderName = "X-CSRF-TOKEN";
    o.FormFieldName = "csrf";
    o.Cookie.Name = "bb_csrf";
    o.Cookie.Path = "/admin";
    o.Cookie.SameSite = SameSiteMode.Strict;
    o.Cookie.SecurePolicy = CookieSecurePolicy.SameAsRequest;
});
builder.Services.AddRateLimiter(o =>
{
    // Five sign-in attempts (and separately five password changes) per address every 15 minutes.
    foreach (var policy in new[] { "login", "password" })
        o.AddPolicy(policy, c => RateLimitPartition.GetFixedWindowLimiter(c.Connection.RemoteIpAddress?.ToString() ?? "unknown",
            _ => new FixedWindowRateLimiterOptions { PermitLimit = 5, Window = TimeSpan.FromMinutes(15), QueueLimit = 0 }));
    o.OnRejected = async (c, _) =>
    {
        var ctx = c.HttpContext;
        ctx.Response.StatusCode = StatusCodes.Status429TooManyRequests;
        ctx.Response.Headers.RetryAfter = "900";
        ctx.RequestServices.GetRequiredService<ILogger<Program>>().LogWarning("Admin sign-in rate limit reached for {Address}", ctx.Connection.RemoteIpAddress);
        if (ctx.Request.Path.StartsWithSegments("/admin/api"))
            await ctx.Response.WriteAsJsonAsync(new { error = "Too many attempts. Wait 15 minutes and try again." });
        else
            await ctx.RequestServices.GetRequiredService<SignInPage>().Show(ctx, "Too many sign-in attempts. Wait 15 minutes and try again.");
    };
});
builder.Services.AddHsts(o => o.MaxAge = TimeSpan.FromDays(180));
builder.Services.AddHttpsRedirection(o => o.RedirectStatusCode = StatusCodes.Status301MovedPermanently);
builder.Services.AddResponseCompression(o => o.EnableForHttps = true);
builder.Services.AddSingleton(sp => new SignInPage(root, admins, sp.GetRequiredService<IAntiforgery>()));
builder.Services.AddSingleton(sp => new ShopCatalog(dataDir, Folder("Shops:Path", "..", "shops"), sp.GetRequiredService<ILogger<ShopCatalog>>()));
builder.Services.AddSingleton(new ShopDesign(Path.Combine(root, "Shop"), builder.Environment.IsDevelopment()));
builder.Services.AddSingleton(sp => new Visits(dataDir, sp.GetRequiredService<ILogger<Visits>>()));
builder.Services.AddSingleton<ShopSite>();
builder.Services.AddSingleton<GitHubImport>();
builder.Services.AddSingleton(new OldSites(Folder("Server:Path", "..", "server")));

var app = builder.Build();
var log = app.Logger;
var shops = app.Services.GetRequiredService<ShopCatalog>();
var site = app.Services.GetRequiredService<ShopSite>();
var import = app.Services.GetRequiredService<GitHubImport>();
var visits = app.Services.GetRequiredService<Visits>();
var old = app.Services.GetRequiredService<OldSites>();
admins.OnError = e => log.LogError(e, "Cannot read the dashboard account {Path}", admins.FilePath);
if (admins.Load() is null) log.LogWarning("No usable dashboard account in {Path} ({Problem})", admins.FilePath, admins.Problem);

IResult Page(string name, int status = 200) =>
    Results.Content(File.ReadAllText(Path.Combine(root, "Content", name + ".html")), "text/html; charset=utf-8", statusCode: status);

app.Use(async (ctx, next) =>
{
    var h = ctx.Response.Headers;
    h.ContentSecurityPolicy = "default-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'";
    h.XContentTypeOptions = "nosniff";
    h["Referrer-Policy"] = "strict-origin-when-cross-origin";
    h["Permissions-Policy"] = "camera=(), microphone=(), geolocation=(), payment=(), usb=()";
    h["Cross-Origin-Opener-Policy"] = "same-origin";
    var admin = ctx.Request.Path.StartsWithSegments("/admin");
    if (admin) h["X-Robots-Tag"] = "noindex, nofollow";
    ctx.Response.OnStarting(() =>
    {
        // Static files set their own caching headers; everything else is revalidated, and the dashboard is never cached.
        if (admin) h.CacheControl = "no-store";
        else if (string.IsNullOrEmpty(h.CacheControl)) h.CacheControl = "no-cache";
        return Task.CompletedTask;
    });
    await next();
});

// Let's Encrypt HTTP validation files written by simple-acme (IIS normally serves them before the app).
app.Use(async (ctx, next) =>
{
    const string prefix = "/.well-known/acme-challenge/";
    var path = ctx.Request.Path.Value ?? "";
    if (!path.StartsWith(prefix, StringComparison.Ordinal)) { await next(); return; }
    var token = path[prefix.Length..];
    var file = Path.Combine(root, ".well-known", "acme-challenge", token);
    if (Regex.IsMatch(token, "^[A-Za-z0-9_-]{8,200}$") && File.Exists(file))
    {
        ctx.Response.ContentType = "text/plain";
        await ctx.Response.SendFileAsync(file);
    }
    else ctx.Response.StatusCode = 404;
});

// www.bilalbaddah.com -> bilalbaddah.com
app.Use(async (ctx, next) =>
{
    var host = ctx.Request.Host;
    if (host.Host.StartsWith("www.", StringComparison.OrdinalIgnoreCase))
    {
        var port = host.Port is int p ? ":" + p : "";
        ctx.Response.Redirect($"{ctx.Request.Scheme}://{host.Host[4..]}{port}{ctx.Request.PathBase}{ctx.Request.Path}{ctx.Request.QueryString}", permanent: true);
        return;
    }
    await next();
});

if (!app.Environment.IsDevelopment())
{
    app.UseHsts();
    // Redirects to HTTPS once the IIS site has an HTTPS binding; plain HTTP keeps working before that.
    app.UseHttpsRedirection();
}

// The shops are open for everyone, so they are served before sign-in is looked at. Their pages are compressed here;
// pages with a security token (the dashboard) are not.
app.UseWhen(ctx => !ctx.Request.Path.StartsWithSegments("/admin"), branch =>
{
    branch.UseResponseCompression();
    branch.Use(async (ctx, next) => { if (!await site.TryServe(ctx)) await next(); });
});

app.UseRouting();
app.UseRateLimiter();
app.UseAuthentication();
app.UseAuthorization();

app.MapMethods("/", ["GET", "HEAD"], () => Results.Redirect("/admin"));

// ---- Sign-in ----
app.MapGet("/admin/login", async (HttpContext ctx, SignInPage page) =>
{
    if (ctx.User.Identity?.IsAuthenticated == true) { ctx.Response.Redirect(SignInPage.SafeNext(ctx.Request.Query["next"]) ?? "/admin"); return; }
    await page.Show(ctx);
});
app.MapPost("/admin/login", async (HttpContext ctx, IAntiforgery antiforgery, SignInPage page) =>
{
    if (!SignInPage.Secure(ctx)) { ctx.Response.StatusCode = 403; await page.Show(ctx); return; }
    try { await antiforgery.ValidateRequestAsync(ctx); }
    catch (AntiforgeryValidationException)
    {
        ctx.Response.StatusCode = 400;
        await page.Show(ctx, "The sign-in form expired. Please try again.");
        return;
    }
    var form = await ctx.Request.ReadFormAsync();
    var username = form["username"].ToString().Trim();
    var password = form["password"].ToString();
    var account = admins.Load();
    // Always run the password hash so a wrong username takes as long as a wrong password.
    var passwordOk = password.Length <= 256 && (account ?? AdminAccount.Dummy).Verify(password);
    if (account is null || !passwordOk || !account.Matches(username))
    {
        log.LogWarning("Failed dashboard sign-in from {Address}", ctx.Connection.RemoteIpAddress);
        ctx.Response.StatusCode = 401;
        await page.Show(ctx, "Incorrect username or password.", username);
        return;
    }
    await SignIn(ctx, account);
    log.LogInformation("Dashboard sign-in from {Address}", ctx.Connection.RemoteIpAddress);
    ctx.Response.StatusCode = StatusCodes.Status303SeeOther;
    ctx.Response.Headers.Location = SignInPage.SafeNext(form["next"]) ?? "/admin";
}).RequireRateLimiting("login");

app.MapPost("/admin/logout", async (HttpContext ctx, IAntiforgery antiforgery) =>
{
    if (ctx.User.Identity?.IsAuthenticated == true)
    {
        try { await antiforgery.ValidateRequestAsync(ctx); }
        catch (AntiforgeryValidationException) { return Results.BadRequest(); }
        await ctx.SignOutAsync();
    }
    return Results.Redirect("/admin/login");
});

// ---- Dashboard ----
app.MapGet("/admin", () => Page("admin")).RequireAuthorization();

var api = app.MapGroup("/admin/api").RequireAuthorization();
api.AddEndpointFilter(async (c, next) =>
{
    var ctx = c.HttpContext;
    if (!HttpMethods.IsGet(ctx.Request.Method) && !HttpMethods.IsHead(ctx.Request.Method))
    {
        var origin = ctx.Request.Headers.Origin.ToString();
        if (origin.Length > 0 && !string.Equals(origin, $"{ctx.Request.Scheme}://{ctx.Request.Host}", StringComparison.OrdinalIgnoreCase))
            return Problem("Request blocked.", 403);
        try { await ctx.RequestServices.GetRequiredService<IAntiforgery>().ValidateRequestAsync(ctx); }
        catch (AntiforgeryValidationException) { return Problem("Your session changed. Refresh the page."); }
    }
    try { return await next(c); }
    catch (Exception e) when (e is IOException or UnauthorizedAccessException)
    {
        log.LogError(e, "Cannot save a change from the dashboard");
        return Problem("The site can't write its files. Run the install script again to fix the permissions.", 500);
    }
});

api.MapGet("/session", (HttpContext ctx, IAntiforgery antiforgery) =>
    Results.Json(new { user = ctx.User.Identity?.Name, csrf = antiforgery.GetAndStoreTokens(ctx).RequestToken }));

api.MapGet("/shops", () => Results.Json(new
{
    message = shops.Message,
    shops = shops.All().OrderByDescending(s => s.Added).ThenBy(s => s.Slug, StringComparer.Ordinal).Select(s =>
    {
        var (total, latest) = visits.For(s.Slug);
        return new
        {
            s.Slug, s.Info.Name, s.Info.Kind, s.Repo, s.Info.Instagram, s.Info.WhatsApp, s.Info.Phone, s.Info.City, s.Info.Photo, s.Info.Products,
            s.Info.Followers, s.Info.Personal, s.Info.Domain, warnings = s.Info.Notes, s.Status, s.Notes, s.Message, s.Added, s.Updated, s.Sent,
            version = s.Folder[(s.Folder.LastIndexOf('.') + 1)..], broken = shops.Broken(s.Slug), visits = total, latest,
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
    var count = shops.Delete(body.Slugs);
    visits.Forget(body.Slugs);
    return Results.Json(new { count });
});

api.MapPost("/message", (Message body) =>
{
    if (body.Text?.Length > 4000) return Problem("This text is too long.");
    shops.SetMessage(string.IsNullOrWhiteSpace(body.Text) ? null : body.Text.Trim());
    return Results.Json(new { ok = true });
});

api.MapPost("/import", (Source body) => import.Start(body.Repo, body.Only, body.Restore) is { } problem ? Problem(problem) : Results.Json(import.Current));
api.MapGet("/import", () => Results.Json(import.Current));

api.MapGet("/old", () => Results.Json(old.Read()));
api.MapPost("/old/delete", (Names body) => old.Ask(body.Slugs) is { } problem ? Problem(problem) : Results.Json(old.Read()));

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

api.MapPost("/password", async (HttpContext ctx, PasswordChange body) =>
{
    var account = admins.Load();
    if (account is null || !account.Verify(body.Current ?? "")) return Problem("Your current password is incorrect.");
    var next = body.Next ?? "";
    if (next.Length is < 10 or > 256) return Problem("Use at least 10 characters for the new password.");
    if (next == body.Current) return Problem("Choose a password you haven't used here.");
    var updated = AdminAccount.Create(account.Username, next);
    admins.Save(updated);
    await SignIn(ctx, updated);
    log.LogInformation("Dashboard password changed by {User}", account.Username);
    return Results.Json(new { ok = true });
}).RequireRateLimiting("password");

app.MapStaticAssets();
app.MapFallback("{*path}", (HttpContext ctx) =>
    HttpMethods.IsGet(ctx.Request.Method) || HttpMethods.IsHead(ctx.Request.Method) ? Page("404", 404) : Results.NotFound());

app.Run();
return 0;

static IResult Problem(string text, int status = 400) => Results.Json(new { error = text }, statusCode: status);

static Task SignIn(HttpContext ctx, AdminAccount account) => ctx.SignInAsync(
    new ClaimsPrincipal(new ClaimsIdentity([new Claim(ClaimTypes.Name, account.Username), new Claim("stamp", account.Stamp)],
        CookieAuthenticationDefaults.AuthenticationScheme)),
    new AuthenticationProperties { IsPersistent = false });

record PasswordChange(string? Current, string? Next);
record ShopChange(string? Status, string? Notes, string? Message);
record Names(string[]? Slugs);
record Message(string? Text);
record Source(string? Repo, string? Only, bool Restore);
