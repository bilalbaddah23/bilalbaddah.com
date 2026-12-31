using System.Globalization;
using System.Net.Security;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Text.RegularExpressions;

// The server looks at itself all day: the disk, the backups and the helper every minute, the certificates and the
// domains of clients every five minutes. The dashboard says in words what is wrong. The address /health only says
// whether something is wrong, so a free alarm service outside can ring the owner's phone. That service also notices
// when the whole server is down, which the server can't tell anyone itself.
sealed class Health(IConfiguration config, IHostEnvironment environment, ShopCatalog shops, Backups backups, OwnDomains domains, ServerLink server, ILogger<Health> log) : BackgroundService
{
    public sealed record Problem(string Text, bool Alarm = true);
    sealed record Site(bool Ours, bool RightName, DateTime? Until);

    public const string Home = "bilalbaddah.com";
    const string Header = "X-WebBloom";
    // From February 2027 the free certificates last 64 days, and simple-acme renews them after 55 days at the latest.
    // So with fewer days left than this, renewing doesn't work.
    public const int DaysLeft = 7;
    static readonly Regex alarms = new("uptime|monitor|statuscake|pingdom|hetrix", RegexOptions.IgnoreCase);

    readonly TimeSpan every = TimeSpan.FromSeconds(config.GetValue("Health:Every", 60.0));
    readonly long room = config.GetValue("Health:Room", 2_000_000_000L);
    readonly string? target = config["Health:Target"];       // only used by the test: the web server that answers for every name
    readonly string mine = Convert.ToHexString(RandomNumberGenerator.GetBytes(8));
    readonly Dictionary<string, int> misses = [];
    IReadOnlyList<Problem> found = [], sites = [];
    int failed;
    long watched;

    // For the dashboard. It looks at the disk and the files again, so what was just repaired is not shown any more.
    public IReadOnlyList<Problem> Problems()
    {
        try { return failed > 2 ? found : found = [.. LookHere(), .. sites]; }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { return found; }
    }
    public IReadOnlyDictionary<string, DateTime> Certificates { get; private set; } = new Dictionary<string, DateTime>();
    // When an alarm service looked for the last time.
    public DateTimeOffset? Watched => Volatile.Read(ref watched) is > 0 and var time ? new(time, TimeSpan.Zero) : null;

    public async Task Answer(HttpContext ctx)
    {
        if (alarms.IsMatch(ctx.Request.Headers.UserAgent.ToString())) Volatile.Write(ref watched, DateTime.UtcNow.Ticks);
        var fine = !found.Any(p => p.Alarm);
        ctx.Response.StatusCode = fine ? 200 : 503;
        ctx.Response.ContentType = "text/plain; charset=utf-8";
        ctx.Response.Headers.CacheControl = "no-store";
        ctx.Response.Headers[Header] = mine;
        if (!HttpMethods.IsHead(ctx.Request.Method)) await ctx.Response.WriteAsync(fine ? "OK" : "Something is wrong. The dashboard says what it is.");
    }

    protected override async Task ExecuteAsync(CancellationToken stop)
    {
        for (var round = 0; ; round++)
        {
            await Task.Delay(round == 0 ? every / 4 : every, stop);
            try
            {
                backups.Daily();
                if (round % 5 == 0) sites = await LookAtSites(stop);
                found = [.. LookHere(), .. sites];
                failed = 0;
            }
            catch (Exception e) when (!stop.IsCancellationRequested)
            {
                log.LogError(e, "The server could not look at itself");
                // A check that stops working without a word would be worse than none.
                if (++failed > 2) found = [new($"The server can't check itself any more. Show this to Claude: {e.Message}")];
            }
        }
    }

    IEnumerable<Problem> LookHere()
    {
        var free = Files.Free(shops.Root);
        var full = free < room;
        if (full) yield return new(string.Create(CultureInfo.InvariantCulture, $"The server disk is almost full: {free / 1e9:0.0} GB left. Delete old websites, then empty the Recycle Bin on the server."));
        foreach (var shop in shops.All().Where(s => s.Real))
            if (shops.Broken(shop.Slug)) yield return new($"The files of {shop.Info.Name} are gone, so nobody can open this website. Bring back its backup.");
            else if (!full && backups.Problem(shop) is { } reason) yield return new($"{shop.Info.Name} could not be backed up. {reason}");
        if (server.State() is { } state && server.Asleep(state)) yield return new("The helper on your server is not running. Run the install script again to repair it.", Alarm: false);
    }

    // Opens the dashboard's address and every client's domain the way a visitor does.
    async Task<List<Problem>> LookAtSites(CancellationToken stop)
    {
        if (target is null && !(OperatingSystem.IsWindows() && environment.IsProduction())) return [];
        var wrong = new List<Problem>();
        var dates = new Dictionary<string, DateTime>();
        void Look(string host, Site site, string repair)
        {
            if (site.Until is not { } until) return;
            dates[host] = until;
            if (site.Ours && !site.RightName) wrong.Add(new($"{host} has the security certificate of another website, so visitors see a warning. {repair}"));
            else if (until < DateTime.UtcNow.AddDays(DaysLeft)) wrong.Add(new(string.Create(CultureInfo.InvariantCulture, $"The security certificate of {host} {(until < DateTime.UtcNow ? "ended" : "ends")} on {until:d MMMM} and was not renewed. Open Settings to see what to do.")));
        }
        // In some networks a server can't open its own address from inside. Then only the certificates are looked at.
        var home = await LookAt(Home, stop);
        var inside = !home.Ours;
        if (inside) home = await LookAt(Home, stop, inside);
        Look(Home, home, "Show this to Claude.");
        var clients = shops.All().Where(s => s.Real && s.Domain is { } own && domains.Ready(own)).ToList();
        foreach (var (name, domain, site) in await Task.WhenAll(clients.Select(async s => (s.Info.Name, s.Domain!, await LookAt(s.Domain!, stop, inside)))))
        {
            // Once can be a short hiccup.
            misses[domain] = site.Ours || inside ? 0 : misses.GetValueOrDefault(domain) + 1;
            if (misses[domain] > 1) wrong.Add(new($"{domain} doesn't open the website of {name} any more. Check that the domain is paid, and that it still points to your server."));
            else if (site.Ours) Look(domain, site, "Open Edit, then Website, remove the domain and connect it again.");
        }
        Certificates = dates;
        return wrong;
    }

    async Task<Site> LookAt(string host, CancellationToken stop, bool inside = false)
    {
        DateTime? until = null;
        var rightName = true;
        using var handler = new SocketsHttpHandler { AllowAutoRedirect = false, UseProxy = false, ConnectTimeout = TimeSpan.FromSeconds(10) };
        // Every certificate is accepted here, because this only looks at it.
        handler.SslOptions.RemoteCertificateValidationCallback = (_, certificate, _, errors) =>
        {
            until = (certificate as X509Certificate2)?.NotAfter.ToUniversalTime();
            rightName = !errors.HasFlag(SslPolicyErrors.RemoteCertificateNameMismatch);
            return true;
        };
        if ((target ?? (inside ? "127.0.0.1:443" : null))?.Split(':') is [var address, var port]) handler.ConnectCallback = async (_, cancel) =>
        {
            var socket = new Socket(SocketType.Stream, ProtocolType.Tcp);
            try { await socket.ConnectAsync(address, int.Parse(port), cancel); return new NetworkStream(socket, true); }
            catch { socket.Dispose(); throw; }
        };
        using var http = new HttpClient(handler) { Timeout = TimeSpan.FromSeconds(20) };
        try
        {
            using var answer = await http.GetAsync($"https://{host}/health", HttpCompletionOption.ResponseHeadersRead, stop);
            return new(answer.Headers.TryGetValues(Header, out var id) && id.Contains(mine), rightName, until);
        }
        catch (Exception e) when (e is HttpRequestException or IOException || e is TaskCanceledException && !stop.IsCancellationRequested) { return new(false, rightName, until); }
    }
}
