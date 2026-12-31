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
        public SortedDictionary<string, int> Days { get; set; } = [];   // "2026-12-31": 12, for the last 60 days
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
    DateTimeOffset cleaned;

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
        // Now and then the old ones go. A flood of made-up visitors may not fill the memory.
        if (seen.Count > 50_000) seen.Clear();
        else if (seen.Count > 5000 && now - cleaned > TimeSpan.FromMinutes(1))
        {
            cleaned = now;
            foreach (var old in seen.Where(p => now - p.Value > window)) seen.TryRemove(old.Key, out _);
        }
        lock (gate)
        {
            if (!tallies.TryGetValue(slug, out var tally)) tallies[slug] = tally = new();
            tally.Total++;
            tally.Latest.Insert(0, now);
            if (tally.Latest.Count > 40) tally.Latest.RemoveRange(40, tally.Latest.Count - 40);
            var day = Day(now);
            tally.Days[day] = tally.Days.GetValueOrDefault(day) + 1;
            while (tally.Days.Count > 60) tally.Days.Remove(tally.Days.Keys.First());
            changed = true;
        }
    }

    public (int Total, DateTimeOffset[] Latest) For(string slug)
    {
        lock (gate) return tallies.TryGetValue(slug, out var t) ? (t.Total, [.. t.Latest]) : (0, []);
    }

    // Days as people in Lebanon count them.
    // Older Windows servers only know the second name.
    static readonly TimeZoneInfo beirut = TimeZoneInfo.TryFindSystemTimeZoneById("Asia/Beirut", out var zone) ||
        TimeZoneInfo.TryFindSystemTimeZoneById("Middle East Standard Time", out zone) ? zone : TimeZoneInfo.Utc;
    public static string Day(DateTimeOffset time) => TimeZoneInfo.ConvertTime(time, beirut).ToString("yyyy-MM-dd");

    int Since(string slug, int days)
    {
        var first = Day(DateTimeOffset.UtcNow.AddDays(1 - days));
        lock (gate) return tallies.TryGetValue(slug, out var t) ? t.Days.Where(d => string.CompareOrdinal(d.Key, first) >= 0).Sum(d => d.Value) : 0;
    }
    public int Week(string slug) => Since(slug, 7);
    public object Recent(string slug) => new { today = Since(slug, 1), week = Week(slug), month = Since(slug, 30), total = For(slug).Total };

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
