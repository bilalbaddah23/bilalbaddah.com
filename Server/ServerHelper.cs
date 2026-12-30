using System.Diagnostics;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Xml.Linq;

// "dotnet Portfolio.dll --server-helper helper.json"
//
// The website itself may not touch other websites on the server. This helper may: a scheduled task runs it every
// minute as SYSTEM, from a folder only administrators can change. It writes the list of old websites for the
// dashboard, reads the names the dashboard asks to delete, checks them again against its own list, and deletes them.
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
}

// What the helper tells the dashboard (status/state.json).
sealed class ServerState
{
    public sealed record Site(string Name, string[] Hosts, string Folder, DateTime? Created, long Size, string? Keep);
    public sealed record Extra(string Name, string What, long Size);
    public sealed record Work(int Done, int Total, string Now);
    public sealed record Result(string Name, bool Ok, string Text, DateTime At);
    public DateTime Checked { get; set; }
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
        using var single = new Mutex(false, @"Global\WebBloomServerHelper");
        try { if (!single.WaitOne(0)) return 0; } catch (AbandonedMutexException) { }
        try { new Worker(settings, Path.Combine(Path.GetDirectoryName(Path.GetFullPath(file))!, "log.txt")).Run(); return 0; }
        finally { single.ReleaseMutex(); }
    }

    sealed class Worker(HelperSettings settings, string logFile)
    {
        sealed record IisSite(string Name, string[] Hosts, string[] Secure, string[] Pools, string[] Paths, string? Id);
        sealed record Request(string[]? Names);

        readonly string root = Path.TrimEndingDirectorySeparator(Path.GetFullPath(settings.Sites));
        readonly string stateFile = Path.Combine(settings.Exchange, "status", "state.json");
        readonly string requests = Path.Combine(settings.Exchange, "requests");
        ServerState state = new();

        public void Run()
        {
            try { state = JsonSerializer.Deserialize<ServerState>(File.ReadAllText(stateFile), Files.Json) ?? new(); }
            catch (Exception e) when (e is IOException or JsonException) { }
            var waiting = Waiting();
            if (waiting.Length == 0 && state.Busy is null && DateTime.UtcNow - state.Checked < TimeSpan.FromMinutes(10))
            {
                File.SetLastWriteTimeUtc(stateFile, DateTime.UtcNow);   // still alive, nothing to do
                return;
            }
            state.Busy = null;
            Look();
            for (; waiting.Length > 0; waiting = Waiting())
            {
                var names = waiting.SelectMany(Take).Distinct(StringComparer.OrdinalIgnoreCase).ToList();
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
                    if (state.Results.Count > 200) state.Results.RemoveRange(200, state.Results.Count - 200);
                }
                state.Busy = null;
                Look();
            }
        }

        string[] Waiting() => Directory.Exists(requests) ? Directory.GetFiles(requests, "*.json") : [];

        static string[] Take(string file)
        {
            try
            {
                var small = new FileInfo(file).Length < 100_000;
                var names = small ? JsonSerializer.Deserialize<Request>(File.ReadAllText(file), Files.Json)?.Names : null;
                return [.. (names ?? []).Where(n => !string.IsNullOrWhiteSpace(n) && n.Length < 300).Take(500)];
            }
            catch (Exception e) when (e is IOException or JsonException) { return []; }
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

        // "treasure" also protects "treasure-old", "www.treasure.com" and every other name with that word in it.
        bool Protected(params IEnumerable<string> names) => names.Any(n => settings.Protect.Any(p =>
            Regex.IsMatch(n, $"(?<![a-z0-9]){Regex.Escape(p)}(?![a-z0-9])", RegexOptions.IgnoreCase)));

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
            if (!process.WaitForExit(120_000)) process.Kill();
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
