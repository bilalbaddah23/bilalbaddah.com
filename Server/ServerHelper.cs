using System.Diagnostics;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Xml.Linq;

// "dotnet Portfolio.dll --server-helper helper.json"
//
// The website itself may not change IIS or touch other websites on the server. This helper may: a scheduled task runs
// it every minute as SYSTEM, from a folder only administrators can change. It writes the list of old websites for the
// dashboard, reads what the dashboard asks for, checks everything again itself, and then does it:
//   Names                  old websites to delete
//   Connect / Disconnect   a client's own domain for one of the shops: IIS host names and a free certificate
sealed class HelperSettings
{
    public required string Exchange { get; init; }        // folder shared with the website
    public required string Sites { get; init; }           // only websites in this folder can be deleted
    public string[] Protect { get; init; } = [];          // names and host names that are never deleted
    public string[] Extras { get; init; } = [];           // other old folders that may be deleted
    public string IisConfig { get; init; } = Path.Combine(Environment.SystemDirectory, "inetsrv", "config", "applicationHost.config");
    public string AppCmd { get; init; } = Path.Combine(Environment.SystemDirectory, "inetsrv", "appcmd.exe");
    public string Netsh { get; init; } = Path.Combine(Environment.SystemDirectory, "netsh.exe");
    public string Renewals { get; init; } = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), "simple-acme");
    // For own domains. Without these the dashboard says that the install script has to run again.
    public string? Site { get; init; }                    // the IIS website that shows the shops
    public string? Address { get; init; }                 // the IP address of this server
    public string? Email { get; init; }                   // for Let's Encrypt
    public string Wacs { get; init; } = @"C:\Tools\simple-acme\app\wacs.exe";
}

// What the dashboard asks for (requests/*.json).
sealed class ServerRequest
{
    public string[]? Names { get; init; }
    public string? Connect { get; init; }
    public string? Disconnect { get; init; }
}

// What the helper tells the dashboard (status/state.json).
sealed class ServerState
{
    public sealed record Site(string Name, string[] Hosts, string Folder, DateTime? Created, long Size, string? Keep);
    public sealed record Extra(string Name, string What, long Size);
    public sealed record Work(int Done, int Total, string Now);
    public sealed record Result(string Name, bool Ok, string Text, DateTime At);
    public sealed record Domain(string Name, bool Ok, bool Www, string? Problem, DateTime At);
    public DateTime Checked { get; set; }
    public string? Address { get; set; }                  // filled in when own domains can be connected
    public List<Domain> Domains { get; set; } = [];
    public string? Connecting { get; set; }
    public List<Site> Sites { get; set; } = [];
    public List<Extra> Extras { get; set; } = [];
    public Work? Busy { get; set; }
    public List<Result> Results { get; set; } = [];
}

static class ServerHelper
{
    public static int Run(string[] args)
    {
        var file = args.Length > 0 ? args[0] : Path.Combine(AppContext.BaseDirectory, "helper.json");
        var settings = JsonSerializer.Deserialize<HelperSettings>(File.ReadAllText(file), Files.Json)!;
        // Never two at the same time for the same folder.
        var place = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(Path.GetFullPath(settings.Exchange).ToLowerInvariant())));
        using var single = new Mutex(false, @"Global\WebBloomServerHelper-" + place[..16]);
        try { if (!single.WaitOne(0)) return 0; } catch (AbandonedMutexException) { }
        try { new Worker(settings, File.GetLastWriteTimeUtc(file), Path.Combine(Path.GetDirectoryName(Path.GetFullPath(file))!, "log.txt")).Run(); return 0; }
        finally { single.ReleaseMutex(); }
    }

    sealed class Worker(HelperSettings settings, DateTime changed, string logFile)
    {
        sealed record IisSite(string Name, string[] Hosts, string[] Secure, string[] Pools, string[] Paths, string? Id);

        readonly string root = Path.TrimEndingDirectorySeparator(Path.GetFullPath(settings.Sites));
        readonly string stateFile = Path.Combine(settings.Exchange, "status", "state.json");
        readonly string requests = Path.Combine(settings.Exchange, "requests");
        ServerState state = new();

        public void Run()
        {
            try { state = JsonSerializer.Deserialize<ServerState>(File.ReadAllText(stateFile), Files.Json) ?? new(); }
            catch (Exception e) when (e is IOException or JsonException) { }
            var waiting = Waiting();
            var address = settings.Site is null || settings.Email is null ? null : settings.Address;
            if (waiting.Length == 0 && state.Busy is null && state.Connecting is null && state.Address == address && state.Checked > changed && DateTime.UtcNow - state.Checked < TimeSpan.FromMinutes(10))
            {
                File.SetLastWriteTimeUtc(stateFile, DateTime.UtcNow);   // still alive, nothing to do
                return;
            }
            (state.Busy, state.Connecting, state.Address) = (null, null, address);
            Look();
            for (; waiting.Length > 0; waiting = Waiting())
            {
                var wanted = waiting.Select(Take).ToList();
                foreach (var r in wanted) if ((r.Connect ?? r.Disconnect) is not null) OwnDomain(r);
                var names = wanted.SelectMany(r => (r.Names ?? []).Where(n => !string.IsNullOrWhiteSpace(n) && n.Length < 300).Take(500)).Distinct(StringComparer.OrdinalIgnoreCase).ToList();
                for (var i = 0; i < names.Count; i++)
                {
                    state.Busy = new(i, names.Count, names[i]);
                    Files.WriteJson(stateFile, state);
                    string? problem;
                    try { problem = Delete(names[i]); }
                    catch (Exception e) { problem = e.Message; }
                    Log($"{names[i]}: {problem ?? "deleted"}");
                    state.Results.RemoveAll(r => r.Name.Equals(names[i], StringComparison.OrdinalIgnoreCase));
                    state.Results.Insert(0, new(names[i], problem is null, problem ?? "Deleted", DateTime.UtcNow));
                    if (state.Results.Count > 500) state.Results.RemoveRange(500, state.Results.Count - 500);
                }
                state.Busy = null;
                Look();
            }
        }

        // The website may write in this folder. A link in its place would lead the helper to files that are not requests.
        string[] Waiting() => new DirectoryInfo(requests) is { Exists: true } folder && !folder.Attributes.HasFlag(FileAttributes.ReparsePoint) ? Directory.GetFiles(requests, "*.json") : [];

        static ServerRequest Take(string file)
        {
            try { return new FileInfo(file).Length < 100_000 ? JsonSerializer.Deserialize<ServerRequest>(File.ReadAllText(file), Files.Json) ?? new() : new(); }
            catch (Exception e) when (e is IOException or JsonException) { return new(); }
            finally { File.Delete(file); }
        }

        // ---- The list ----
        List<IisSite> Iis()
        {
            var config = XDocument.Load(settings.IisConfig).Root!.Element("system.applicationHost")!.Element("sites")!;
            var standardPool = (string?)config.Element("applicationDefaults")?.Attribute("applicationPool") ?? "DefaultAppPool";
            return [.. config.Elements("site").Select(s =>
            {
                var bindings = (s.Element("bindings")?.Elements("binding") ?? []).Select(b => (Kind: (string?)b.Attribute("protocol") ?? "", Host: ((string?)b.Attribute("bindingInformation") ?? "").Split(':')[^1].ToLowerInvariant())).ToList();
                var apps = s.Elements("application").ToList();
                return new IisSite((string)s.Attribute("name")!, [.. bindings.Select(b => b.Host).Where(h => h.Length > 0).Distinct()],
                    [.. bindings.Where(b => b.Kind == "https" && b.Host.Length > 0).Select(b => b.Host).Distinct()],
                    [.. apps.Select(a => (string?)a.Attribute("applicationPool") ?? standardPool).Distinct(StringComparer.OrdinalIgnoreCase)],
                    [.. apps.SelectMany(a => a.Elements("virtualDirectory")).Select(v => Environment.ExpandEnvironmentVariables((string?)v.Attribute("physicalPath") ?? "")).Where(p => p.Length > 0)],
                    (string?)s.Attribute("id"));
            })];
        }

        // "C:\Sites\Old\rose\publish" -> "rose". Null for everything outside that folder.
        string? FolderOf(string path)
        {
            string full;
            try { full = Path.TrimEndingDirectorySeparator(Path.GetFullPath(path)); } catch (Exception e) when (e is ArgumentException or NotSupportedException) { return null; }
            return full.StartsWith(root + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase) ? full[(root.Length + 1)..].Split(Path.DirectorySeparatorChar)[0] : null;
        }

        // "treasure" also protects "treasure2", "treasure-old", "www.treasure.com" and every other name with it.
        bool Protected(params IEnumerable<string> names) => names.Any(n => settings.Protect.Any(p => n.Contains(p, StringComparison.OrdinalIgnoreCase)));

        string? Keep(IisSite site)
        {
            var folders = site.Paths.Select(FolderOf).ToList();
            if (Protected([site.Name, .. site.Hosts, .. folders.OfType<string>()])) return "Protected";
            return folders.Count == 0 || folders.Contains(null) || folders.Distinct(StringComparer.OrdinalIgnoreCase).Count() > 1 ? "Its files are in an unusual place" : null;
        }

        void Look()
        {
            var sites = Iis();
            var used = sites.SelectMany(s => s.Paths).Select(FolderOf).OfType<string>().ToHashSet(StringComparer.OrdinalIgnoreCase);
            state.Sites = [.. sites.Where(s => s.Paths.Any(p => FolderOf(p) is not null)).Select(s =>
            {
                var folder = s.Paths.Select(FolderOf).OfType<string>().First();
                var path = Path.Combine(root, folder);
                return new ServerState.Site(s.Name, s.Hosts, folder, Directory.Exists(path) ? Directory.GetCreationTimeUtc(path) : null, Size(path), Keep(s));
            }).OrderBy(s => s.Name, StringComparer.OrdinalIgnoreCase)];
            var loose = Directory.Exists(root) ? Directory.GetDirectories(root).Where(d => !used.Contains(Path.GetFileName(d)) && !Protected([Path.GetFileName(d)])) : [];
            state.Extras = [.. settings.Extras.Where(Directory.Exists).Select(e => new ServerState.Extra(e, "Old folder", Size(e))),
                .. loose.Select(d => new ServerState.Extra(d, "Folder without a website", Size(d)))];
            LookAtDomains(sites);
            state.Checked = DateTime.UtcNow;
            Files.WriteJson(stateFile, state);
        }

        static long Size(string folder)
        {
            if (!Directory.Exists(folder)) return 0;
            var all = new EnumerationOptions { RecurseSubdirectories = true, IgnoreInaccessible = true, AttributesToSkip = FileAttributes.ReparsePoint };
            try { return new DirectoryInfo(folder).EnumerateFiles("*", all).Sum(f => f.Length); } catch (IOException) { return 0; }
        }

        // ---- Deleting ----
        // Returns null when everything is gone, or what went wrong.
        string? Delete(string name)
        {
            var sites = Iis();
            if (sites.Find(s => s.Name.Equals(name, StringComparison.OrdinalIgnoreCase)) is not { } site)
            {
                var extra = state.Extras.Find(e => e.Name.Equals(name, StringComparison.OrdinalIgnoreCase));
                if (extra is null) return "Not on the list of old websites.";
                // Checked again: a loose folder may have become a website since the list was made.
                if (FolderOf(extra.Name) is { } loose && sites.Any(s => s.Paths.Any(p => loose.Equals(FolderOf(p), StringComparison.OrdinalIgnoreCase)))) return "A website uses this folder now.";
                StopPrograms(extra.Name);
                return DeleteFolder(extra.Name);
            }
            if (Keep(site) is { } reason) return reason + ", so it was not deleted.";
            var folder = FolderOf(site.Paths[0])!;
            var others = sites.Where(s => s != site).ToList();
            var pools = site.Pools.Where(p => !others.Any(o => o.Pools.Contains(p, StringComparer.OrdinalIgnoreCase)) && !Protected([p]) && !p.StartsWith("DefaultAppPool", StringComparison.OrdinalIgnoreCase) && !p.StartsWith(".NET", StringComparison.OrdinalIgnoreCase)).ToList();

            foreach (var pool in pools) Command(settings.AppCmd, "stop", "apppool", "/apppool.name:" + pool);
            var answer = Command(settings.AppCmd, "delete", "site", site.Name);
            if (Iis().Any(s => s.Name.Equals(site.Name, StringComparison.OrdinalIgnoreCase))) return "IIS did not delete the website. " + answer;
            foreach (var pool in pools)
            {
                for (var i = 0; i < 40 && Command(settings.AppCmd, "list", "wp", "/apppool.name:" + pool).Contains("WP "); i++) Thread.Sleep(500);
                Command(settings.AppCmd, "delete", "apppool", pool);
            }
            foreach (var host in site.Secure.Where(h => !others.Any(o => o.Secure.Contains(h)))) Command(settings.Netsh, "http", "delete", "sslcert", $"hostnameport={host}:443");
            StopRenewals(site);
            if (others.Any(o => o.Paths.Any(p => folder.Equals(FolderOf(p), StringComparison.OrdinalIgnoreCase)))) return "The website is deleted. Its files stay, because another website uses the same folder.";
            return DeleteFolder(Path.Combine(root, folder));
        }

        // ---- Own domains ----
        IisSite? Shops(List<IisSite> sites) => sites.Find(s => s.Name.Equals(settings.Site, StringComparison.OrdinalIgnoreCase));

        // What IIS says decides whether a domain works. The last problem is kept until it does.
        void LookAtDomains(List<IisSite> sites)
        {
            if (Shops(sites) is not { } site) return;
            var names = state.Domains.Select(d => d.Name).Concat(site.Hosts.Where(h => !h.StartsWith("www.") && !Protected([h]) && OwnDomains.Valid(h))).Distinct().ToList();
            state.Domains = [.. names.Select(n =>
            {
                var before = state.Domains.Find(d => d.Name == n);
                var ok = site.Secure.Contains(n);
                return new ServerState.Domain(n, ok, site.Secure.Contains("www." + n), ok ? null : before?.Problem, before?.At ?? DateTime.UtcNow);
            }).Where(d => d.Ok || d.Problem is not null || site.Hosts.Contains(d.Name))];
        }

        void OwnDomain(ServerRequest request)
        {
            var name = (request.Connect ?? request.Disconnect)!.ToLowerInvariant();
            state.Connecting = name;
            Files.WriteJson(stateFile, state);
            string? problem;
            try { problem = request.Connect is not null ? Connect(name) : Disconnect(name); }
            catch (Exception e) { problem = e.Message; }
            Log($"{(request.Connect is not null ? "connect" : "disconnect")} {name}: {problem ?? "done"}");
            state.Connecting = null;
            state.Domains.RemoveAll(d => d.Name == name);
            if (problem is not null && OwnDomains.Valid(name)) state.Domains.Add(new(name, false, false, problem, DateTime.UtcNow));
            Look();
        }

        string? Connect(string domain)
        {
            if (settings.Site is null || settings.Address is null || settings.Email is null) return "Run the install script on the server again.";
            if (!OwnDomains.Valid(domain) || domain.StartsWith("www.") || Protected([domain])) return "This domain can't be used.";
            var sites = Iis();
            if (Shops(sites) is not { Id: { } id } site) return $"IIS has no website called {settings.Site}.";
            string[] both = [domain, "www." + domain];
            if (sites.Find(s => s != site && s.Hosts.Any(both.Contains)) is { } other) return $"The old website {other.Name} on this server still uses this domain. Delete it on the page Old websites first.";
            // Let's Encrypt only gives a certificate for names that point here, and stops answering after a few failures.
            var ready = both.Where(h => OwnDomains.Addresses(h).Result.Contains(settings.Address)).ToArray();
            if (!ready.Contains(domain)) return $"{domain} doesn't point to this server yet.";
            foreach (var host in ready.Where(h => !site.Hosts.Contains(h)))
                Command(settings.AppCmd, "set", "site", "/site.name:" + site.Name, $"/+bindings.[protocol='http',bindingInformation='*:80:{host}']");
            if (Shops(Iis())?.Hosts.Contains(domain) != true) return "IIS did not accept the domain.";
            if (ready.All(site.Secure.Contains)) return null;
            // The fixed id gives every domain exactly one certificate, also when www is added to it later.
            var answer = Command(settings.Wacs, "--source", "iis", "--siteid", id, "--host", string.Join(',', ready), "--id", "webbloom-" + domain, "--installation", "iis", "--emailaddress", settings.Email, "--accepttos");
            Log(answer);
            return Shops(Iis())?.Secure.Contains(domain) == true ? null : "The free certificate could not be made. Wait ten minutes and try again. The reason is in the file log.txt in C:\\Tools\\WebBloom-Server.";
        }

        string? Disconnect(string domain)
        {
            if (!OwnDomains.Valid(domain) || Protected([domain])) return "This domain can't be removed.";
            var sites = Iis();
            if (Shops(sites) is not { } site) return null;
            foreach (var host in new[] { domain, "www." + domain })
            {
                if (site.Hosts.Contains(host)) Command(settings.AppCmd, "set", "site", "/site.name:" + site.Name, $"/-bindings.[protocol='http',bindingInformation='*:80:{host}']");
                if (!site.Secure.Contains(host)) continue;
                Command(settings.AppCmd, "set", "site", "/site.name:" + site.Name, $"/-bindings.[protocol='https',bindingInformation='*:443:{host}']");
                Command(settings.Netsh, "http", "delete", "sslcert", $"hostnameport={host}:443");
            }
            StopRenewals(site with { Hosts = [domain, "www." + domain] });
            return Shops(Iis())?.Hosts.Contains(domain) == true ? "IIS did not remove the domain. Try again." : null;
        }

        // simple-acme keeps one file for every certificate it renews. Without the website the renewal would fail for ever.
        void StopRenewals(IisSite site)
        {
            if (!Directory.Exists(settings.Renewals)) return;
            foreach (var file in Directory.GetFiles(settings.Renewals, "*.renewal.json", SearchOption.AllDirectories))
                try
                {
                    using var json = JsonDocument.Parse(File.ReadAllText(file));
                    var o = json.RootElement.GetProperty("TargetPluginOptions");
                    string[] List(string key) => o.TryGetProperty(key, out var v) && v.ValueKind == JsonValueKind.Array ? [.. v.EnumerateArray().Select(x => x.ToString())] : [];
                    string[] ids = List("IncludeSiteIds"), hosts = List("IncludeHosts");
                    if (hosts.Length > 0 && hosts.All(h => site.Hosts.Contains(h.ToLowerInvariant())) && ids.All(i => i == site.Id)) File.Delete(file);
                }
                catch (Exception e) when (e is IOException or JsonException or KeyNotFoundException or InvalidOperationException or UnauthorizedAccessException) { Log($"{file}: {e.Message}"); }
        }

        static void StopPrograms(string folder)
        {
            foreach (var process in Process.GetProcesses())
                try
                {
                    if (process.Id == Environment.ProcessId || process.MainModule?.FileName is not { } path || !path.StartsWith(folder + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase)) continue;
                    process.Kill(true);
                    process.WaitForExit(5000);
                }
                catch (Exception e) when (e is System.ComponentModel.Win32Exception or InvalidOperationException or NotSupportedException) { }
        }

        string? DeleteFolder(string folder)
        {
            var full = Path.TrimEndingDirectorySeparator(Path.GetFullPath(folder));
            var allowed = settings.Extras.Any(e => full.Equals(Path.TrimEndingDirectorySeparator(Path.GetFullPath(e)), StringComparison.OrdinalIgnoreCase)) ||
                root.Equals(Path.GetDirectoryName(full), StringComparison.OrdinalIgnoreCase) && !Protected([Path.GetFileName(full)]);
            if (!allowed) return "This folder may not be deleted.";
            Exception? last = null;
            for (var i = 0; i < 12; i++)
            {
                if (!Directory.Exists(full)) return null;
                try { DeleteTree(new DirectoryInfo(full)); return null; }
                catch (Exception e) when (e is IOException or UnauthorizedAccessException) { last = e; Thread.Sleep(1000); }
            }
            return "Some files are still in use. Close the program that uses them and delete again. " + last!.Message;
        }

        static void DeleteTree(DirectoryInfo folder)
        {
            // A link to another folder is removed itself. What it points to is left alone.
            if (folder.LinkTarget is null && (folder.Attributes & FileAttributes.ReparsePoint) == 0)
            {
                foreach (var file in folder.EnumerateFiles())
                {
                    if (file.LinkTarget is null && file.IsReadOnly) file.IsReadOnly = false;
                    file.Delete();
                }
                foreach (var sub in folder.EnumerateDirectories()) DeleteTree(sub);
                if (OperatingSystem.IsWindows()) folder.Attributes = FileAttributes.Directory;
            }
            folder.Delete(false);
        }

        static string Command(string program, params string[] args)
        {
            var info = new ProcessStartInfo(program) { RedirectStandardOutput = true, RedirectStandardError = true, UseShellExecute = false, CreateNoWindow = true };
            foreach (var arg in args) info.ArgumentList.Add(arg);
            using var process = Process.Start(info)!;
            var error = process.StandardError.ReadToEndAsync();
            var text = process.StandardOutput.ReadToEnd();
            if (!process.WaitForExit(300_000)) process.Kill();
            return Regex.Replace(text + " " + error.Result, @"\s+", " ").Trim();
        }

        void Log(string text)
        {
            try
            {
                if (File.Exists(logFile) && new FileInfo(logFile).Length > 1_000_000) File.Move(logFile, logFile + ".old", true);
                File.AppendAllText(logFile, $"{DateTime.Now:yyyy-MM-dd HH:mm:ss} {text}{Environment.NewLine}");
            }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException) { }
        }
    }
}
