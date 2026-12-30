using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Antiforgery;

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
}

// "dotnet Portfolio.dll --set-admin [username]" creates or resets the dashboard account.
static class AdminSetup
{
    public static int Run(AdminStore store, string? username)
    {
        Console.WriteLine("Dashboard account");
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

sealed class SignInPage(string root, AdminStore admins, IAntiforgery antiforgery)
{
    readonly string template = File.ReadAllText(Path.Combine(root, "Content", "login.html"));

    public static bool Secure(HttpContext c) =>
        c.Request.IsHttps || c.Connection.RemoteIpAddress is { } ip && IPAddress.IsLoopback(ip);

    // Only same-site paths, so the sign-in page can't be used to send people to another website.
    public static string? SafeNext(string? next) =>
        next is { Length: > 0 and < 2000 } && next[0] == '/' && !next.StartsWith("//") && !next.StartsWith("/\\") && !next.Any(char.IsControl)
            ? next : null;

    public async Task Show(HttpContext ctx, string? message = null, string username = "")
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
        html = html.Replace("{{notice}}", message is null ? "" : $"<p class=\"notice\" role=\"alert\">{E(message)}</p>");
        ctx.Response.ContentType = "text/html; charset=utf-8";
        await ctx.Response.WriteAsync(html);
    }
}
