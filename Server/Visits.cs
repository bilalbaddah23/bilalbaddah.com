using System.Collections.Concurrent;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Authentication;

// Counts how often a shop is opened, so we can see whether the client looked at the demo.
// No addresses are stored: they are only used, scrambled and in memory, to count one person once per half hour.
sealed class Visits : IDisposable
{
    public sealed class Tally
    {
        public int Total { get; set; }
        public List<DateTimeOffset> Latest { get; set; } = [];
    }

    // Link previews and robots. The Instagram and Facebook apps open pages for real people, so those do count.
    static readonly Regex robots = new(@"^WhatsApp/|(?<!cu)bot\b|crawl|spider|slurp|preview|facebookexternalhit|facebookcatalog|meta-external|headless|lighthouse|curl/|wget/|python|okhttp|go-http|java/|node|axios|scan|monitor", RegexOptions.IgnoreCase);
    static readonly TimeSpan window = TimeSpan.FromMinutes(30);

    readonly Lock gate = new();
    readonly byte[] salt = RandomNumberGenerator.GetBytes(32);
    readonly ConcurrentDictionary<string, DateTimeOffset> seen = new();
    readonly Dictionary<string, Tally> tallies;
    readonly string file;
    readonly ILogger log;
    readonly Timer timer;
    bool changed;

    public Visits(string dataDir, ILogger<Visits> log)
    {
        this.log = log;
        file = Path.Combine(dataDir, "visits.json");
        try { tallies = JsonSerializer.Deserialize<Dictionary<string, Tally>>(File.ReadAllText(file), Files.Json) ?? []; }
        catch (Exception e) when (e is IOException or JsonException or UnauthorizedAccessException) { tallies = []; }
        timer = new(_ => Save(), null, TimeSpan.FromSeconds(15), TimeSpan.FromSeconds(15));
    }

    public async Task Count(HttpContext ctx, string slug)
    {
        var r = ctx.Request;
        var agent = r.Headers.UserAgent.ToString();
        var purpose = r.Headers["Sec-Purpose"].ToString() + r.Headers["Purpose"];
        if (!HttpMethods.IsGet(r.Method) || agent.Length < 20 || robots.IsMatch(agent) || purpose.Contains("prefetch") ||
            r.Headers["Sec-Fetch-Dest"].ToString() is not ("" or "document")) return;
        // Our own visits don't count while signed in to the dashboard.
        if ((await ctx.AuthenticateAsync()).Succeeded) return;
        var now = DateTimeOffset.UtcNow;
        var who = Convert.ToHexString(HMACSHA256.HashData(salt, Encoding.UTF8.GetBytes($"{slug}|{ctx.Connection.RemoteIpAddress}|{agent}")));
        var again = seen.TryGetValue(who, out var last) && now - last < window;
        seen[who] = now;
        if (again) return;
        if (seen.Count > 5000) foreach (var old in seen.Where(p => now - p.Value > window)) seen.TryRemove(old.Key, out _);
        lock (gate)
        {
            if (!tallies.TryGetValue(slug, out var tally)) tallies[slug] = tally = new();
            tally.Total++;
            tally.Latest.Insert(0, now);
            if (tally.Latest.Count > 40) tally.Latest.RemoveRange(40, tally.Latest.Count - 40);
            changed = true;
        }
    }

    public (int Total, DateTimeOffset[] Latest) For(string slug)
    {
        lock (gate) return tallies.TryGetValue(slug, out var t) ? (t.Total, [.. t.Latest]) : (0, []);
    }

    public void Forget(IEnumerable<string> slugs)
    {
        lock (gate) foreach (var slug in slugs) changed |= tallies.Remove(slug);
    }

    void Save()
    {
        lock (gate)
        {
            if (!changed) return;
            try { Files.WriteJson(file, tallies); changed = false; }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException) { log.LogError(e, "Cannot save {Path}", file); }
        }
    }

    public void Dispose() { timer.Dispose(); Save(); }
}
