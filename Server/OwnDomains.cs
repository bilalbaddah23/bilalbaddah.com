using System.Globalization;
using System.Net;
using System.Text.Json;
using System.Text.RegularExpressions;

// A client's own domain: is it a good name, does it point to this server, and is it connected?
sealed class OwnDomains(ServerLink server)
{
    // "https://www.Rose.com/shop" -> "rose.com". Null when it can't be a domain.
    public static string? Clean(string? text)
    {
        var name = Regex.Replace(text?.Trim().ToLowerInvariant() ?? "", @"^(https?://)?(www\.)?|[/?#:].*$|\.$", "");
        try { name = new IdnMapping().GetAscii(name); } catch (ArgumentException) { return null; }
        return Valid(name) ? name : null;
    }
    public static bool Valid(string name) => name.Length is >= 4 and <= 100 && Regex.IsMatch(name, @"\A(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,22}[a-z0-9])\z");

    // Windows remembers for minutes that a name didn't exist. A public DNS server gives the answer of this moment.
    static readonly HttpClient http = new() { Timeout = TimeSpan.FromSeconds(6), DefaultRequestHeaders = { { "User-Agent", "WebBloom" } } };
    static readonly string dns = Environment.GetEnvironmentVariable("WEBBLOOM_DNS") ?? "https://dns.google/resolve?name={host}&type=A";   // only changed by the test
    public static async Task<string[]> Addresses(string host)
    {
        try
        {
            using var json = JsonDocument.Parse(await http.GetStringAsync(dns.Replace("{host}", host)));
            if (json.RootElement.GetProperty("Status").GetInt32() is 0 or 3)
                return json.RootElement.TryGetProperty("Answer", out var all) ? [.. all.EnumerateArray().Where(a => a.GetProperty("type").GetInt32() == 1).Select(a => a.GetProperty("data").GetString()!)] : [];
        }
        catch (Exception e) when (e is HttpRequestException or TaskCanceledException or JsonException or KeyNotFoundException or InvalidOperationException) { }
        try { return [.. (await Dns.GetHostAddressesAsync(host, System.Net.Sockets.AddressFamily.InterNetwork)).Select(a => a.ToString())]; }
        catch (Exception e) when (e is System.Net.Sockets.SocketException or ArgumentException) { return []; }
    }

    // Visitors may be sent to the domain once it works with https.
    public bool Ready(string domain) => server.State()?.Domains.Any(d => d.Ok && d.Name.Equals(domain, StringComparison.OrdinalIgnoreCase)) == true;

    // IIS has this domain, or the server is working on it.
    public bool Known(string domain) => server.State() is { } s && (s.Connecting == domain || s.Domains.Any(d => d.Name == domain));

    // Everything the dashboard shows about the domain of one shop.
    public async Task<object> Look(string? domain, bool check)
    {
        var state = server.State();
        var address = state?.Address;
        var known = domain is null ? null : state?.Domains.Find(d => d.Name == domain);
        async Task<object> Record(string host, string name)
        {
            var found = await Addresses(host);
            return new { host, name, found, ok = address is not null && found.Contains(address) };
        }
        return new
        {
            domain, address, helper = address is null ? "missing" : server.Asleep(state!) ? "asleep" : "ok",
            connected = known?.Ok == true, www = known?.Www == true, problem = known?.Problem, at = known?.At, busy = state?.Connecting is not null || server.Waiting,
            records = domain is null || address is null || !check ? null : await Task.WhenAll(Record(domain, "@"), Record("www." + domain, "www")),
        };
    }

    public string? Connect(string domain) => Send(new() { Connect = domain });
    public string? Disconnect(string domain) => Send(new() { Disconnect = domain });
    string? Send(ServerRequest request)
    {
        if (server.State()?.Address is null) return "The server helper is too old for this. Run the install script on the server once.";
        server.Send(request);
        return null;
    }
}
