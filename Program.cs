using System.Security.Claims;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Antiforgery;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.DataProtection;

// Two command-line modes besides the website itself:
//   --set-admin [username]   creates or resets the dashboard account
//   --server-helper ...      does what this website may not do itself in IIS (a scheduled task, see ServerHelper.cs)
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
        var who = c.Principal!;
        var account = Access.IsOwner(who) ? admins.Load()
            : Access.ShopOf(who) is { } slug ? c.HttpContext.RequestServices.GetRequiredService<ShopCatalog>().Find(slug)?.Login : null;
        if (account is null || !account.Matches(who.Identity?.Name) || who.FindFirstValue("stamp") != account.Stamp)
        {
            c.RejectPrincipal();
            await c.HttpContext.SignOutAsync();
        }
    };
});
builder.Services.AddAuthorization(o => o.AddPolicy(Access.Owner, p => p.RequireClaim("role", Access.Owner)));
builder.Services.AddAntiforgery(o =>
{
    o.HeaderName = "X-CSRF-TOKEN";
    o.FormFieldName = "csrf";
    o.Cookie.Name = "bb_csrf";
    o.Cookie.Path = "/admin";
    o.Cookie.SameSite = SameSiteMode.Strict;
    o.Cookie.SecurePolicy = CookieSecurePolicy.SameAsRequest;
});
builder.Services.AddHsts(o => o.MaxAge = TimeSpan.FromDays(180));
builder.Services.AddHttpsRedirection(o => o.RedirectStatusCode = StatusCodes.Status301MovedPermanently);
builder.Services.AddResponseCompression(o => o.EnableForHttps = true);
builder.Services.AddSingleton(sp => new SignInPage(root, admins, sp.GetRequiredService<ShopCatalog>(), sp.GetRequiredService<IAntiforgery>()));
builder.Services.AddSingleton(sp => new ShopCatalog(dataDir, Folder("Shops:Path", "..", "shops"), sp.GetRequiredService<ILogger<ShopCatalog>>()));
builder.Services.AddSingleton(new ShopDesign(Path.Combine(root, "Shop"), builder.Environment.IsDevelopment()));
builder.Services.AddSingleton(sp => new Visits(dataDir, sp.GetRequiredService<ILogger<Visits>>()));
builder.Services.AddSingleton<ShopSite>();
builder.Services.AddSingleton<GitHubImport>();
builder.Services.AddSingleton(sp => new Orders(dataDir, sp.GetRequiredService<ILogger<Orders>>()));
builder.Services.AddSingleton(new ServerLink(Folder("Server:Path", "..", "server")));
builder.Services.AddSingleton<OldSites>();
builder.Services.AddSingleton<OwnDomains>();
builder.Services.AddSingleton(sp => new Backups(Folder("Backups:Path", "..", "backups"), sp.GetRequiredService<ShopCatalog>(), sp.GetRequiredService<Orders>(), sp.GetRequiredService<ILogger<Backups>>()));
builder.Services.AddSingleton<Health>();
builder.Services.AddHostedService(sp => sp.GetRequiredService<Health>());

var app = builder.Build();
var log = app.Logger;
var shops = app.Services.GetRequiredService<ShopCatalog>();
var site = app.Services.GetRequiredService<ShopSite>();
var domains = app.Services.GetRequiredService<OwnDomains>();
var health = app.Services.GetRequiredService<Health>();
var wrongPasswords = new Attempts(10, TimeSpan.FromMinutes(15));
admins.OnError = e => log.LogError(e, "Cannot read the dashboard account {Path}", admins.FilePath);
if (admins.Load() is null) log.LogWarning("No usable dashboard account in {Path} ({Problem})", admins.FilePath, admins.Problem);

IResult Page(string name, int status = 200) =>
    Results.Content(File.ReadAllText(Path.Combine(root, "Content", name + ".html")), "text/html; charset=utf-8", statusCode: status);

app.Use(async (ctx, next) =>
{
    var h = ctx.Response.Headers;
    h.ContentSecurityPolicy = "default-src 'self'; img-src 'self' data: blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'";
    h.XContentTypeOptions = "nosniff";
    h["Referrer-Policy"] = "strict-origin-when-cross-origin";
    h["Permissions-Policy"] = "camera=(), microphone=(), geolocation=(), payment=(), usb=()";
    h["Cross-Origin-Opener-Policy"] = "same-origin";
    var admin = ctx.Request.Path.StartsWithSegments("/admin");
    if (admin) h["X-Robots-Tag"] = "noindex, nofollow";
    ctx.Response.OnStarting(() =>
    {
        // Static files set their own caching headers; everything else is revalidated, and the dashboard's data is never kept.
        if (admin && !Path.HasExtension(ctx.Request.Path)) h.CacheControl = "no-store";
        else if (string.IsNullOrEmpty(h.CacheControl)) h.CacheControl = "no-cache";
        return Task.CompletedTask;
    });
    await next();
});

// For an alarm service outside: 200 when everything works, 503 when the owner has to look. The same on every domain.
app.Use((ctx, next) => ctx.Request.Path == "/health" ? health.Answer(ctx) : next());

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

// www.bilalbaddah.com -> bilalbaddah.com, and the same for the domains of clients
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
    // Redirects to HTTPS once the IIS site has an HTTPS binding; plain HTTP keeps working before that. A client's new
    // domain works without HTTPS for the minute until its certificate is there.
    app.UseWhen(ctx => shops.ByHost(ctx.Request.Host.Host)?.Shop.Domain is not { } domain || domains.Ready(domain), secure => secure.UseHttpsRedirection());
}

// The shops are open for everyone, so they are served before sign-in is looked at. Their pages are compressed here;
// pages with a security token (the dashboard) are not.
app.UseWhen(ctx => !ctx.Request.Path.StartsWithSegments("/admin"), branch =>
{
    branch.UseResponseCompression();
    branch.Use(async (ctx, next) => { if (!await site.TryServe(ctx)) await next(); });
});

// A client's website without a sign-in has no dashboard at all.
app.UseWhen(ctx => shops.ByHost(ctx.Request.Host.Host) is { Shop.Login: null } && !Path.HasExtension(ctx.Request.Path), none => none.Run(ctx => Page("404", 404).ExecuteAsync(ctx)));

app.UseRouting();
app.UseAuthentication();
app.UseAuthorization();

string[] look = ["GET", "HEAD"];    // alarm services often only ask for the HEAD of a page
app.MapMethods("/", look, () => Results.Redirect("/admin"));

// ---- Sign-in ----
app.MapMethods("/admin/login", look, async (HttpContext ctx, SignInPage page) =>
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
    if (!wrongPasswords.Take(ctx))
    {
        log.LogWarning("Too many failed sign-ins from {Address}", ctx.Connection.RemoteIpAddress);
        ctx.Response.StatusCode = StatusCodes.Status429TooManyRequests;
        ctx.Response.Headers.RetryAfter = "900";
        await page.Show(ctx, "Too many wrong passwords. Wait 15 minutes and try again.");
        return;
    }
    var form = await ctx.Request.ReadFormAsync();
    var username = form["username"].ToString().Trim();
    var password = form["password"].ToString();
    // On a client's own domain only that client can sign in. On the main address the owner and every client can.
    var shop = shops.ByHost(ctx.Request.Host.Host)?.Shop;
    var account = shop is null ? admins.Load() : shop.Login;
    if (shop is null && account?.Matches(username) != true && shops.ByLogin(username) is { } client) (shop, account) = (client, client.Login);
    // Always run the password hash so a wrong username takes as long as a wrong password.
    var passwordOk = password.Length <= 256 && (account ?? AdminAccount.Dummy).Verify(password);
    if (account is null || !passwordOk || !account.Matches(username))
    {
        log.LogWarning("Failed dashboard sign-in from {Address}", ctx.Connection.RemoteIpAddress);
        ctx.Response.StatusCode = 401;
        await page.Show(ctx, "Incorrect username or password.", username);
        return;
    }
    wrongPasswords.GiveBack(ctx);
    await SignIn(ctx, account, shop?.Slug, password.Length < 10);
    log.LogInformation("Dashboard sign-in from {Address} ({Shop})", ctx.Connection.RemoteIpAddress, shop?.Slug ?? "owner");
    ctx.Response.StatusCode = StatusCodes.Status303SeeOther;
    ctx.Response.Headers.Location = SignInPage.SafeNext(form["next"]) ?? "/admin";
});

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
// The owner sees all shops. A client only sees the editor of their own website.
app.MapMethods("/admin", look, (HttpContext ctx) => Page(Access.IsOwner(ctx.User) ? "admin" : "edit")).RequireAuthorization();
app.MapGet("/admin/edit/{slug}", (HttpContext ctx, string slug) => Access.MayEdit(ctx.User, slug) ? Page("edit") : Results.Redirect("/admin")).RequireAuthorization();

var signedIn = app.MapGroup("/admin/api").RequireAuthorization();
signedIn.AddEndpointFilter(async (c, next) =>
{
    var ctx = c.HttpContext;
    if (!HttpMethods.IsGet(ctx.Request.Method) && !HttpMethods.IsHead(ctx.Request.Method))
    {
        var origin = ctx.Request.Headers.Origin.ToString();
        if (origin.Length > 0 && !string.Equals(origin, $"{ctx.Request.Scheme}://{ctx.Request.Host}", StringComparison.OrdinalIgnoreCase))
            return Api.Problem("Request blocked.", 403);
        try { await ctx.RequestServices.GetRequiredService<IAntiforgery>().ValidateRequestAsync(ctx); }
        catch (AntiforgeryValidationException) { return Results.Json(new { error = "Your session changed. Refresh the page.", renew = true }, statusCode: 400); }
    }
    try { return await next(c); }
    catch (Exception e) when (e is IOException or UnauthorizedAccessException)
    {
        log.LogError(e, "Cannot save a change from the dashboard");
        return Api.Problem(!Access.IsOwner(ctx.User) ? "Something is wrong on the server. Please tell the person who made your website."
            : e is DirectoryNotFoundException or FileNotFoundException ? "The files of this website are gone from the server. Bring back its backup. For a demo, choose More and then Update from GitHub."
            : e is IOException && Files.Free(dataDir) < 300_000_000 ? Files.Full
            : "The site can't write its files. Run the install script again to fix the permissions.", 500);
    }
});

signedIn.MapGet("/session", (HttpContext ctx, IAntiforgery antiforgery) =>
    Results.Json(new { user = ctx.User.Identity?.Name, shop = Access.ShopOf(ctx.User), weak = ctx.User.HasClaim(c => c.Type == "weak"), csrf = antiforgery.GetAndStoreTokens(ctx).RequestToken }));

signedIn.MapPost("/password", async (HttpContext ctx, PasswordChange body) =>
{
    var shop = Access.ShopOf(ctx.User);
    var account = shop is null ? admins.Load() : shops.Find(shop)?.Login;
    if (!wrongPasswords.Take(ctx)) return Api.Problem("Too many wrong passwords. Wait 15 minutes and try again.", 429);
    if (account is null || !account.Verify(body.Current ?? "")) return Api.Problem("Your current password is incorrect.");
    wrongPasswords.GiveBack(ctx);
    var next = body.Next ?? "";
    if (next.Length is < 10 or > 256) return Api.Problem("Use at least 10 characters for the new password.");
    if (next == body.Current) return Api.Problem("Choose a password you haven't used here.");
    var updated = AdminAccount.Create(account.Username, next);
    if (shop is null) admins.Save(updated);
    else if (shops.SetLogin(shop, updated) is { } problem) return Api.Problem(problem);
    await SignIn(ctx, updated, shop);
    log.LogInformation("Dashboard password changed by {User}", account.Username);
    return Results.Json(new { ok = true });
});

EditorApi.Map(signedIn, app.Services);
Api.Map(signedIn.MapGroup("").RequireAuthorization(Access.Owner), app.Services, admins);

app.MapStaticAssets();
app.MapFallback("{*path}", (HttpContext ctx) =>
    HttpMethods.IsGet(ctx.Request.Method) || HttpMethods.IsHead(ctx.Request.Method) ? Page("404", 404) : Results.NotFound());

app.Run();
return 0;

static Task SignIn(HttpContext ctx, AdminAccount account, string? shop, bool weak = false) => ctx.SignInAsync(
    new ClaimsPrincipal(new ClaimsIdentity([new Claim(ClaimTypes.Name, account.Username), new Claim("stamp", account.Stamp), shop is null ? new("role", Access.Owner) : new("shop", shop),
        .. weak ? [new Claim("weak", "1")] : Array.Empty<Claim>()], CookieAuthenticationDefaults.AuthenticationScheme)),
    new AuthenticationProperties { IsPersistent = false });

record PasswordChange(string? Current, string? Next);
