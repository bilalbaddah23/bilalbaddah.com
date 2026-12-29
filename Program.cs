using System.Net;
using System.Net.Mail;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Threading.RateLimiting;
using Microsoft.AspNetCore.Antiforgery;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.DataProtection;

// "dotnet Portfolio.dll --set-admin [username]" creates or resets the dashboard account, then exits.
var setup = args.Length > 0 && args[0] == "--set-admin";
var builder = WebApplication.CreateBuilder(setup ? [] : args);
var root = builder.Environment.ContentRootPath;
var dataDir = Path.GetFullPath(builder.Configuration["Portfolio:DataPath"] ?? Path.Combine(root, "App_Data"));
var admins = new AdminStore(Path.Combine(dataDir, "admin.json"));
var site = new SiteSettings(Path.Combine(dataDir, "settings.json"));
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
    o.ExpireTimeSpan = TimeSpan.FromHours(4);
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
            await ctx.RequestServices.GetRequiredService<Pages>().Login(ctx, "Too many sign-in attempts. Wait 15 minutes and try again.");
    };
});
builder.Services.AddHsts(o => o.MaxAge = TimeSpan.FromDays(180));
builder.Services.AddHttpsRedirection(o => o.RedirectStatusCode = StatusCodes.Status301MovedPermanently);
builder.Services.AddSingleton(sp => new Pages(root, admins, site, sp.GetRequiredService<IAntiforgery>()));

var app = builder.Build();
var log = app.Logger;
var seedFile = Path.Combine(root, "Content", "profile.json");
var liveFile = Path.Combine(dataDir, "profile.json");
var backupDir = Path.Combine(dataDir, "backups");
var options = new JsonSerializerOptions(JsonSerializerDefaults.Web) { WriteIndented = true };
var compact = new JsonSerializerOptions(JsonSerializerDefaults.Web);
var templates = new[] { "home", "cv", "admin", "404" }.ToDictionary(n => n, n => File.ReadAllText(Path.Combine(root, "Content", n + ".html")));
var writeLock = new object();
var backupName = new Regex(@"^profile-\d{8}-\d{6}-\d{3}$");
ReadProfile();
admins.OnError = e => log.LogError(e, "Cannot read the dashboard account {Path}", admins.FilePath);
if (admins.Load() is null) log.LogWarning("No usable dashboard account in {Path} ({Problem})", admins.FilePath, admins.Problem);

// Dashboard edits live in App_Data. Until the first save the site shows the profile shipped in Content.
ProfileEntry ReadProfile()
{
    if (File.Exists(liveFile))
    {
        try { return Load(liveFile, true); }
        catch (Exception e) when (e is IOException or JsonException or InvalidDataException)
        {
            log.LogError(e, "Saved profile {Path} is unreadable; showing the default profile", liveFile);
        }
    }
    return Load(seedFile, false);

    ProfileEntry Load(string path, bool live)
    {
        using var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
        using var reader = new StreamReader(stream);
        var raw = reader.ReadToEnd();
        var profile = JsonSerializer.Deserialize<Profile>(raw, options);
        if (profile is null || !profile.Valid()) throw new InvalidDataException("Invalid portfolio content in " + path);
        return new(raw, profile, Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(raw)))[..32], live);
    }
}

string Fill(string template, Dictionary<string, string> fields) =>
    Regex.Replace(template, @"\{\{(\w+)\}\}", m => fields.TryGetValue(m.Groups[1].Value, out var v) ? v : m.Value);

Dictionary<string, string> Fields(Profile p)
{
    string E(string s) => HtmlEncoder.Default.Encode(s);
    var names = p.Name.Trim().Split(' ', 2, StringSplitOptions.RemoveEmptyEntries);
    var current = p.Experience.FirstOrDefault(x => x.Period.Contains("present", StringComparison.OrdinalIgnoreCase));
    var person = new Dictionary<string, object?>
    {
        ["@context"] = "https://schema.org", ["@type"] = "Person", ["name"] = p.Name, ["jobTitle"] = p.Role,
        ["url"] = "https://bilalbaddah.com/", ["email"] = "mailto:" + p.Email, ["sameAs"] = new[] { p.Github, p.Linkedin },
        ["alumniOf"] = new Dictionary<string, string> { ["@type"] = "CollegeOrUniversity", ["name"] = p.School.Split('·')[0].Trim() },
    };
    if (current is not null) person["worksFor"] = new Dictionary<string, string> { ["@type"] = "Organization", ["name"] = current.Company };
    // System.Text.Json escapes <, > and & by default, so both blocks are safe inside <script> elements.
    return new()
    {
        ["name"] = E(p.Name), ["first"] = E(names[0]), ["last"] = E(names.ElementAtOrDefault(1) ?? ""), ["intro"] = E(p.Intro),
        ["role"] = E(p.Role), ["email"] = E(p.Email), ["github"] = E(p.Github), ["linkedin"] = E(p.Linkedin),
        ["year"] = DateTime.UtcNow.Year.ToString(), ["data"] = JsonSerializer.Serialize(p, compact),
        ["ld"] = JsonSerializer.Serialize(person, compact),
    };
}

IResult Page(string name, int status = 200) =>
    Results.Content(Fill(templates[name], Fields(ReadProfile().Profile)), "text/html; charset=utf-8", Encoding.UTF8, status);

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
app.UseRouting();
app.UseRateLimiter();
app.UseAuthentication();
app.UseAuthorization();

// Private mode (the default): visitors only ever see the sign-in page. Only what that page needs is served to them.
string[] signInFiles = ["/style.css", "/admin.css", "/login.js", "/favicon.ico", "/robots.txt",
    "/assets/bb.svg", "/assets/inter.woff2", "/assets/plex.woff2", "/assets/apple-touch-icon.png"];
app.Use(async (ctx, next) =>
{
    var path = ctx.Request.Path;
    if (site.Private && ctx.User.Identity?.IsAuthenticated != true && !path.StartsWithSegments("/admin") &&
        !signInFiles.Contains(path.Value, StringComparer.OrdinalIgnoreCase))
    {
        ctx.Response.Headers["X-Robots-Tag"] = "noindex, nofollow";
        if (HttpMethods.IsGet(ctx.Request.Method) || HttpMethods.IsHead(ctx.Request.Method))
        {
            var target = path.Value + ctx.Request.QueryString.Value;
            ctx.Response.Redirect(target == "/" ? "/admin/login" : "/admin/login?next=" + Uri.EscapeDataString(target));
        }
        else ctx.Response.StatusCode = 401;
        return;
    }
    await next();
});

string[] read = ["GET", "HEAD"];
app.MapMethods("/", read, () => Page("home"));
app.MapMethods("/cv", read, () => Page("cv"));
app.MapMethods("/profile", read, (HttpResponse res) =>
{
    var entry = ReadProfile();
    res.Headers.ETag = $"\"{entry.Version}\"";
    return Results.Json(entry.Profile, options);
});

// ---- Dashboard ----
app.MapGet("/admin/login", async (HttpContext ctx, Pages pages) =>
{
    if (ctx.User.Identity?.IsAuthenticated == true) { ctx.Response.Redirect(Pages.SafeNext(ctx.Request.Query["next"]) ?? "/admin"); return; }
    await pages.Login(ctx);
});
app.MapPost("/admin/login", async (HttpContext ctx, IAntiforgery antiforgery, Pages pages) =>
{
    if (!Pages.Secure(ctx)) { ctx.Response.StatusCode = 403; await pages.Login(ctx); return; }
    try { await antiforgery.ValidateRequestAsync(ctx); }
    catch (AntiforgeryValidationException)
    {
        ctx.Response.StatusCode = 400;
        await pages.Login(ctx, "The sign-in form expired. Please try again.");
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
        await pages.Login(ctx, "Incorrect username or password.", username);
        return;
    }
    await SignIn(ctx, account);
    log.LogInformation("Dashboard sign-in from {Address}", ctx.Connection.RemoteIpAddress);
    ctx.Response.StatusCode = StatusCodes.Status303SeeOther;
    ctx.Response.Headers.Location = Pages.SafeNext(form["next"]) ?? "/admin";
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

app.MapGet("/admin", () => Page("admin")).RequireAuthorization();

var api = app.MapGroup("/admin/api").RequireAuthorization();
api.AddEndpointFilter(async (c, next) =>
{
    var ctx = c.HttpContext;
    if (HttpMethods.IsGet(ctx.Request.Method) || HttpMethods.IsHead(ctx.Request.Method)) return await next(c);
    var origin = ctx.Request.Headers.Origin.ToString();
    if (origin.Length > 0 && !string.Equals(origin, $"{ctx.Request.Scheme}://{ctx.Request.Host}", StringComparison.OrdinalIgnoreCase))
        return Results.Json(new { error = "Request blocked." }, statusCode: 403);
    try { await ctx.RequestServices.GetRequiredService<IAntiforgery>().ValidateRequestAsync(ctx); }
    catch (AntiforgeryValidationException) { return Results.Json(new { error = "Your session changed. Refresh the page." }, statusCode: 400); }
    return await next(c);
});

api.MapGet("/session", (HttpContext ctx, IAntiforgery antiforgery) => Results.Json(new
{
    user = ctx.User.Identity?.Name,
    csrf = antiforgery.GetAndStoreTokens(ctx).RequestToken,
    source = ReadProfile().Live ? "dashboard" : "default",
    @private = site.Private,
}));

api.MapPost("/visibility", (HttpContext ctx, Visibility body) =>
{
    try { site.SetPrivate(body.Private); }
    catch (Exception e) when (e is IOException or UnauthorizedAccessException)
    {
        log.LogError(e, "Cannot save {Path}", site.FilePath);
        return Results.Json(new { error = "The site can't write to its App_Data folder. Run the install script again to fix the permissions." }, statusCode: 500);
    }
    log.LogInformation("Site made {Mode} by {User}", body.Private ? "private" : "public", ctx.User.Identity?.Name);
    return Results.Json(new { @private = site.Private });
});

api.MapGet("/profile", (HttpResponse res) =>
{
    var entry = ReadProfile();
    res.Headers.ETag = $"\"{entry.Version}\"";
    return Results.Json(entry.Profile, options);
});

api.MapGet("/profile/download", () =>
    Results.File(Encoding.UTF8.GetBytes(ReadProfile().Raw), "application/json", "profile.json"));

api.MapPut("/profile", async (HttpContext ctx) =>
{
    var request = ctx.Request;
    if (request.ContentLength is null or > 150_000) return Results.Json(new { error = "Content is too long. Shorten the text and retry." }, statusCode: 413);
    if (!request.HasJsonContentType()) return Results.StatusCode(415);
    Profile? data;
    try { data = await request.ReadFromJsonAsync<Profile>(options); }
    catch (JsonException) { data = null; }
    if (data is null || !data.Valid())
        return Results.Json(new { error = "Some fields are empty, too long or invalid. Check emails and https:// links." }, statusCode: 400);
    lock (writeLock)
    {
        var current = ReadProfile();
        if (request.Headers.IfMatch.ToString() != $"\"{current.Version}\"")
            return Results.Json(new { error = "Someone saved changes in another tab. Copy your edits, refresh and try again." }, statusCode: 409);
        Directory.CreateDirectory(backupDir);
        File.WriteAllText(Path.Combine(backupDir, $"profile-{DateTime.UtcNow:yyyyMMdd-HHmmss-fff}.json"), current.Raw);
        foreach (var old in Directory.GetFiles(backupDir, "profile-*.json").OrderDescending().Skip(30)) File.Delete(old);
        var temp = liveFile + ".tmp";
        File.WriteAllText(temp, JsonSerializer.Serialize(data, options) + "\n");
        File.Move(temp, liveFile, true);
        log.LogInformation("Profile saved by {User}", ctx.User.Identity?.Name);
        return Results.Json(new { version = ReadProfile().Version });
    }
});

api.MapGet("/backups", () => Results.Json(
    (Directory.Exists(backupDir) ? Directory.GetFiles(backupDir, "profile-*.json") : [])
        .Select(Path.GetFileNameWithoutExtension).OfType<string>().Where(n => backupName.IsMatch(n)).OrderDescending()
        .Select(id => new { id, saved = DateTime.ParseExact(id[8..27], "yyyyMMdd-HHmmss-fff", null, System.Globalization.DateTimeStyles.AssumeUniversal | System.Globalization.DateTimeStyles.AdjustToUniversal) })));

api.MapGet("/backups/{id}", (string id) =>
{
    var file = Path.Combine(backupDir, id + ".json");
    if (!backupName.IsMatch(id) || !File.Exists(file)) return Results.NotFound();
    var profile = JsonSerializer.Deserialize<Profile>(File.ReadAllText(file), options);
    return profile is null ? Results.NotFound() : Results.Json(profile, options);
});

api.MapPost("/password", async (HttpContext ctx, PasswordChange body) =>
{
    var account = admins.Load();
    if (account is null || !account.Verify(body.Current ?? ""))
        return Results.Json(new { error = "Your current password is incorrect." }, statusCode: 400);
    var next = body.Next ?? "";
    if (next.Length is < 10 or > 256) return Results.Json(new { error = "Use at least 10 characters for the new password." }, statusCode: 400);
    if (next == body.Current) return Results.Json(new { error = "Choose a password you haven't used here." }, statusCode: 400);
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

static Task SignIn(HttpContext ctx, AdminAccount account) => ctx.SignInAsync(
    new ClaimsPrincipal(new ClaimsIdentity([new Claim(ClaimTypes.Name, account.Username), new Claim("stamp", account.Stamp)],
        CookieAuthenticationDefaults.AuthenticationScheme)),
    new AuthenticationProperties { IsPersistent = false });

record ProfileEntry(string Raw, Profile Profile, string Version, bool Live);
record PasswordChange(string? Current, string? Next);
record Visibility(bool Private);
record Project(string Title, string Company, string Summary, string Details, string Stack, string Link, string Art);
record Role(string Title, string Company, string Period, string Description);
record Skill(string Category, string Items);
record Profile(string Name, string Role, string Intro, string Email, string Github, string Linkedin, string About,
    string Education, string School, string Years, string Coursework, string Languages, Project[] Projects, Role[] Experience, Skill[] Skills)
{
    static bool Text(string? value, int limit = 3000) => !string.IsNullOrWhiteSpace(value) && value.Length <= limit;
    static bool Link(string? url) => Text(url, 500) && Uri.TryCreate(url, UriKind.Absolute, out var u) &&
        u.Scheme == Uri.UriSchemeHttps && !string.IsNullOrEmpty(u.Host) && u.UserInfo.Length == 0;
    public bool Valid() => Text(Name, 70) && Text(Role, 100) && Text(Intro, 350) && Text(Email, 200) &&
        MailAddress.TryCreate(Email, out var mail) && mail.Address == Email && !Email.Any(c => "?&#%".Contains(c)) &&
        Link(Github) && Link(Linkedin) && Text(About) && Text(Education) && Text(School) && Text(Years) &&
        Text(Coursework) && Text(Languages) &&
        Projects is { Length: > 0 and <= 30 } && Projects.All(x => x != null && Text(x.Title) && Text(x.Company) && Text(x.Summary) && Text(x.Details) && Text(x.Stack) &&
            (x.Link == "" || Link(x.Link)) && x.Art is "banking" or "messages" or "web") &&
        Experience is { Length: > 0 and <= 30 } && Experience.All(x => x != null && Text(x.Title) && Text(x.Company) && Text(x.Period) && Text(x.Description)) &&
        Skills is { Length: > 0 and <= 30 } && Skills.All(x => x != null && Text(x.Category) && Text(x.Items));
}

sealed record AdminAccount(string Username, string Salt, string Hash, int Iterations, string Stamp)
{
    static readonly Lazy<AdminAccount> dummy = new(() => Create("-", Convert.ToBase64String(RandomNumberGenerator.GetBytes(18))));
    public static AdminAccount Dummy => dummy.Value;

    public static AdminAccount Create(string username, string password, int iterations = 600_000)
    {
        var salt = RandomNumberGenerator.GetBytes(16);
        var hash = Rfc2898DeriveBytes.Pbkdf2(password, salt, iterations, HashAlgorithmName.SHA256, 32);
        return new(username, Convert.ToBase64String(salt), Convert.ToBase64String(hash), iterations,
            Convert.ToBase64String(RandomNumberGenerator.GetBytes(16)));
    }

    public bool Verify(string password)
    {
        try
        {
            var expected = Convert.FromBase64String(Hash);
            var actual = Rfc2898DeriveBytes.Pbkdf2(password, Convert.FromBase64String(Salt), Iterations, HashAlgorithmName.SHA256, expected.Length);
            return CryptographicOperations.FixedTimeEquals(actual, expected);
        }
        catch (FormatException) { return false; }
    }

    public bool Matches(string? username) => username is not null &&
        CryptographicOperations.FixedTimeEquals(Encoding.UTF8.GetBytes(username.Trim().ToLowerInvariant()), Encoding.UTF8.GetBytes(Username.ToLowerInvariant()));
}

sealed class AdminStore(string path)
{
    static readonly JsonSerializerOptions json = new(JsonSerializerDefaults.Web) { WriteIndented = true };
    public string FilePath => path;
    public Action<Exception>? OnError { get; set; }
    // Why the last Load() returned null: "missing", "unreadable" or "invalid".
    public string? Problem { get; private set; }

    public AdminAccount? Load()
    {
        try
        {
            // ReadAllText (not File.Exists) so that a permissions problem isn't mistaken for a missing file.
            var a = JsonSerializer.Deserialize<AdminAccount>(File.ReadAllText(path), json);
            var ok = a is { Username.Length: > 0, Salt.Length: > 0, Hash.Length: > 0, Iterations: >= 100_000, Stamp.Length: > 0 };
            Problem = ok ? null : "invalid";
            return ok ? a : null;
        }
        catch (Exception e) when (e is FileNotFoundException or DirectoryNotFoundException) { Problem = "missing"; }
        catch (Exception e) when (e is UnauthorizedAccessException or IOException) { Problem = "unreadable"; OnError?.Invoke(e); }
        catch (JsonException e) { Problem = "invalid"; OnError?.Invoke(e); }
        return null;
    }

    public void Save(AdminAccount account)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        var temp = path + ".tmp";
        File.WriteAllText(temp, JsonSerializer.Serialize(account, json));
        File.Move(temp, path, true);
    }
}

static class AdminSetup
{
    public static int Run(AdminStore store, string? username)
    {
        Console.WriteLine("Portfolio dashboard account");
        if (username is null) { Console.Write("Username: "); username = Console.ReadLine(); }
        username = username?.Trim() ?? "";
        if (!Regex.IsMatch(username, "^[A-Za-z0-9._-]{3,40}$"))
        {
            Console.Error.WriteLine("Use 3-40 letters, digits, dots, dashes or underscores for the username.");
            return 2;
        }
        string password;
        if (Console.IsInputRedirected) password = Console.ReadLine() ?? "";
        else
        {
            password = Secret("Password: ");
            if (Secret("Repeat password: ") != password) { Console.Error.WriteLine("The passwords don't match."); return 2; }
        }
        if (password.Length is < 8 or > 256) { Console.Error.WriteLine("Use 8-256 characters for the password."); return 2; }
        store.Save(AdminAccount.Create(username, password));
        Console.WriteLine($"Saved {store.FilePath}. Older dashboard sessions are signed out.");
        return 0;
    }

    static string Secret(string label)
    {
        Console.Write(label);
        var text = new StringBuilder();
        for (var key = Console.ReadKey(true); key.Key != ConsoleKey.Enter; key = Console.ReadKey(true))
        {
            if (key.Key == ConsoleKey.Backspace) { if (text.Length > 0) text.Length--; }
            else if (!char.IsControl(key.KeyChar)) text.Append(key.KeyChar);
        }
        Console.WriteLine();
        return text.ToString();
    }
}

sealed class SiteSettings(string path)
{
    static readonly JsonSerializerOptions json = new(JsonSerializerDefaults.Web) { WriteIndented = true };
    readonly Lock gate = new();
    bool? cached;
    public string FilePath => path;

    // Private unless the owner made the site public. An unreadable settings file also counts as private.
    public bool Private
    {
        get
        {
            lock (gate)
            {
                if (cached is { } value) return value;
                try { cached = JsonSerializer.Deserialize<Stored>(File.ReadAllText(path), json)?.PrivateSite ?? true; }
                catch (Exception e) when (e is IOException or UnauthorizedAccessException or JsonException) { return true; }
                return cached.Value;
            }
        }
    }

    public void SetPrivate(bool value)
    {
        lock (gate)
        {
            Directory.CreateDirectory(Path.GetDirectoryName(path)!);
            var temp = path + ".tmp";
            File.WriteAllText(temp, JsonSerializer.Serialize(new Stored(value), json));
            File.Move(temp, path, true);
            cached = value;
        }
    }

    record Stored(bool PrivateSite);
}

sealed class Pages(string root, AdminStore admins, SiteSettings site, IAntiforgery antiforgery)
{
    readonly string template = File.ReadAllText(Path.Combine(root, "Content", "login.html"));

    public static bool Secure(HttpContext c) =>
        c.Request.IsHttps || c.Connection.RemoteIpAddress is { } ip && IPAddress.IsLoopback(ip);

    // Only same-site paths, so the sign-in page can't be used to send people to another website.
    public static string? SafeNext(string? next) =>
        next is { Length: > 0 and < 2000 } && next[0] == '/' && !next.StartsWith("//") && !next.StartsWith("/\\") && !next.Any(char.IsControl)
            ? next : null;

    public async Task Login(HttpContext ctx, string? message = null, string username = "")
    {
        string E(string s) => HtmlEncoder.Default.Encode(s);
        var html = template;
        var account = admins.Load();
        if (!Secure(ctx)) message = "For your security, sign-in only works over HTTPS. Open the https:// address of this site.";
        else if (account is null) message = admins.Problem switch
        {
            "unreadable" => "The site can't open its account file (App_Data\\admin.json). Run the install script again to fix the folder permissions.",
            "invalid" => "The account file is damaged. On the server, open the site folder and run: dotnet Portfolio.dll --set-admin bilaladmin",
            _ => "The dashboard account isn't set up yet. On the server, open the site folder and run: dotnet Portfolio.dll --set-admin bilaladmin",
        };
        if (!Secure(ctx) || account is null)
            html = Regex.Replace(html, "<!--form-->.*?<!--/form-->", "", RegexOptions.Singleline);
        else
            html = html.Replace("{{csrf}}", E(antiforgery.GetAndStoreTokens(ctx).RequestToken ?? "")).Replace("{{username}}", E(username))
                .Replace("{{next}}", E(SafeNext(ctx.Request.HasFormContentType ? (await ctx.Request.ReadFormAsync())["next"] : ctx.Request.Query["next"]) ?? ""));
        var priv = site.Private;
        html = html.Replace("{{sub}}", priv ? "This website is private. Sign in to continue." : "Only the site owner can sign in here.")
            .Replace("{{back}}", priv ? "" : "<a class=\"home\" href=\"/\">← Back to the portfolio</a>");
        html = html.Replace("{{notice}}", message is null ? "" : $"<p class=\"notice\" role=\"alert\">{E(message)}</p>");
        ctx.Response.ContentType = "text/html; charset=utf-8";
        await ctx.Response.WriteAsync(html);
    }
}
