using System.Net;
using System.Net.Sockets;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Antiforgery;

// Second is the owner's two-step sign-in, encrypted (see TwoStep.cs).
sealed record AdminAccount(string Username, string Salt, string Hash, int Iterations, string Stamp, string? Second = null)
{
    static readonly Lazy<AdminAccount> dummy = new(() => Create("-", Convert.ToBase64String(RandomNumberGenerator.GetBytes(18))));
    public static AdminAccount Dummy => dummy.Value;

    public static AdminAccount Create(string username, string password, int iterations = 600_000)
    {
        var salt = RandomNumberGenerator.GetBytes(16);
        var hash = Rfc2898DeriveBytes.Pbkdf2(password, salt, iterations, HashAlgorithmName.SHA256, 32);
        return new(username, Convert.ToBase64String(salt), Convert.ToBase64String(hash), iterations, NewStamp());
    }
    public static string NewStamp() => Convert.ToBase64String(RandomNumberGenerator.GetBytes(16));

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

    // A changed password or two-step sign-in gives the account a new stamp, so older cookies don't count any more.
    public bool Is(ClaimsPrincipal? who) => who is not null && Matches(who.Identity?.Name) && who.FindFirstValue("stamp") == Stamp;
}

sealed class AdminStore(string path)
{
    public string FilePath => path;
    public Action<Exception>? OnError { get; set; }
    // Why the last Load() returned null: "missing", "unreadable" or "invalid".
    public string? Problem { get; private set; }

    public AdminAccount? Load()
    {
        try
        {
            // ReadAllText (not File.Exists) so that a permissions problem isn't mistaken for a missing file.
            var a = JsonSerializer.Deserialize<AdminAccount>(File.ReadAllText(path), Files.Json);
            var ok = a is { Username.Length: > 0, Salt.Length: > 0, Hash.Length: > 0, Iterations: >= 100_000, Stamp.Length: > 0 };
            Problem = ok ? null : "invalid";
            return ok ? a : null;
        }
        catch (Exception e) when (e is FileNotFoundException or DirectoryNotFoundException) { Problem = "missing"; }
        catch (Exception e) when (e is UnauthorizedAccessException or IOException) { Problem = "unreadable"; OnError?.Invoke(e); }
        catch (JsonException e) { Problem = "invalid"; OnError?.Invoke(e); }
        return null;
    }

    public void Save(AdminAccount account) => Files.WriteJson(path, account);

    // One change at a time, so two requests at the same moment can't use the same code. Answers nothing when nothing changed.
    public AdminAccount? Change(Func<AdminAccount, AdminAccount?> change)
    {
        lock (gate)
        {
            if (Load() is not { } account || change(account) is not { } updated) return null;
            Save(updated);
            return updated;
        }
    }
    readonly Lock gate = new();
}

// Wrong passwords and codes. An attempt counts before it is checked, so a thousand at the same moment don't get around
// the limit, and is given back when it was right.
sealed class Attempts(int most, TimeSpan window)
{
    readonly Dictionary<string, (int Count, DateTime Since)> all = [];
    readonly Lock gate = new();
    // Who a visitor is for the limits. One person can have billions of IPv6 addresses, but the first half is the same.
    public static string From(HttpContext ctx) => ctx.Connection.RemoteIpAddress is not { } address ? "" : From(address);
    public static string From(IPAddress address) => address.AddressFamily == AddressFamily.InterNetworkV6 && !address.IsIPv4MappedToIPv6
        ? Convert.ToHexString(address.GetAddressBytes(), 0, 8) : address.MapToIPv4().ToString();

    public bool Take(string who)
    {
        lock (gate)
        {
            var now = DateTime.UtcNow;
            if (all.Count > 10_000) foreach (var old in all.Where(x => now - x.Value.Since > window).Select(x => x.Key).ToList()) all.Remove(old);
            var (count, since) = all.GetValueOrDefault(who);
            if (now - since > window) (count, since) = (0, now);
            if (count >= most) return false;
            all[who] = (count + 1, since);
            return true;
        }
    }
    public void GiveBack(string who) { lock (gate) if (all.TryGetValue(who, out var x) && x.Count > 0) all[who] = (x.Count - 1, x.Since); }
    public int Count(string who) { lock (gate) return all.TryGetValue(who, out var x) && DateTime.UtcNow - x.Since <= window ? x.Count : 0; }
}

// "dotnet Portfolio.dll --set-admin [username]" creates or resets the dashboard account. It also turns the two-step
// sign-in off, for when the phone and the backup codes are lost.
static class AdminSetup
{
    public static int Run(AdminStore store, string? username)
    {
        Console.WriteLine("Dashboard account");
        if (username is null) { Console.Write("Username: "); username = Console.ReadLine(); }
        username = username?.Trim() ?? "";
        if (!Regex.IsMatch(username, @"\A[A-Za-z0-9._-]{3,40}\z"))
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
        var twoStep = store.Load()?.Second is not null;
        store.Save(AdminAccount.Create(username, password));
        Console.WriteLine($"Saved {store.FilePath}. Older dashboard sessions are signed out.{(twoStep ? " The two-step sign-in is off now. Turn it on again in Settings." : "")}");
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

sealed class SignInPage(string root, AdminStore admins, SecondStep second, ShopCatalog shops, IAntiforgery antiforgery)
{
    readonly string template = File.ReadAllText(Path.Combine(root, "Content", "login.html"));

    public static bool Secure(HttpContext c) =>
        c.Request.IsHttps || c.Connection.RemoteIpAddress is { } ip && IPAddress.IsLoopback(ip);

    // Only same-site paths, so the sign-in page can't be used to send people to another website.
    public static string? SafeNext(string? next) =>
        next is { Length: > 0 and < 2000 } && next[0] == '/' && !next.StartsWith("//") && !next.StartsWith("/\\") && !next.Any(char.IsControl)
            ? next : null;

    // The page that asks for the password, or with "code" the one after it that asks for the code.
    public async Task Show(HttpContext ctx, string? message = null, string username = "", bool code = false)
    {
        string E(string s) => HtmlEncoder.Default.Encode(s);
        const string reset = "On the server, open the site folder and run: dotnet Portfolio.dll --set-admin bilaladmin";
        var client = shops.ByHost(ctx.Request.Host.Host)?.Shop;
        var account = client is null ? admins.Load() : client.Login;
        var problem = !Secure(ctx) ? "For your security, sign-in only works over HTTPS. Open the https:// address of this site."
            : account is null ? admins.Problem switch
            {
                "unreadable" => "The site can't open its account file (App_Data\\admin.json). Run the install script again to fix the folder permissions.",
                "invalid" => $"The account file is damaged. {reset}",
                _ => $"The dashboard account isn't set up yet. {reset}",
            }
            : code && second.Of(account) is null ? $"The server can't check your codes any more. {reset}" : null;
        var html = Regex.Replace(template, problem is not null ? "<!--(form|code)-->.*<!--/(form|code)-->" : code ? "<!--form-->.*<!--/form-->" : "<!--code-->.*<!--/code-->", "", RegexOptions.Singleline);
        if (problem is null)
            html = html.Replace("{{csrf}}", E(antiforgery.GetAndStoreTokens(ctx).RequestToken ?? "")).Replace("{{username}}", E(username)).Replace("{{time}}", $"{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()}")
                .Replace("{{next}}", E(SafeNext(ctx.Request.HasFormContentType ? (await ctx.Request.ReadFormAsync())["next"] : ctx.Request.Query["next"]) ?? ""));
        else message = problem;
        html = html.Replace("{{title}}", E(code ? "Type the code from your phone" : "Sign in to " + (client?.Info.Name ?? "WebBloom"))).Replace("{{logo}}", client is null ? "<img src=\"/admin/bb.svg\" alt=\"\" width=\"66\" height=\"36\">\n" : "").Replace("{{notice}}", message is null ? "" : $"<p class=\"notice\" role=\"alert\">{E(message)}</p>");
        ctx.Response.ContentType = "text/html; charset=utf-8";
        await ctx.Response.WriteAsync(html);
    }
}
