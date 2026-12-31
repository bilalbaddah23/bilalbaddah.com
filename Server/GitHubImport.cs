using System.Collections.Concurrent;
using System.IO.Compression;
using System.Text.RegularExpressions;

// Downloads a repository from the owner's GitHub account and puts every shop in it online.
sealed class GitHubImport(ShopCatalog catalog, IConfiguration config, ILogger<GitHubImport> log)
{
    public sealed class Job
    {
        public required string Source { get; set; }     // the repositories: what was written in the box, or what was new
        public required string Repo { get; set; }       // the one it is working on
        public string Step { get; set; } = "Starting";
        public bool Running { get; set; } = true;
        public string? Error { get; set; }
        // The dashboard reads these while the import still adds to them.
        public ConcurrentQueue<string> Added { get; } = [];
        public ConcurrentQueue<string> Updated { get; } = [];
        public ConcurrentQueue<string> Deleted { get; } = [];
        public ConcurrentQueue<string> Kept { get; } = [];     // changed in the dashboard, so not replaced
        public ConcurrentQueue<string> Problems { get; } = [];
        public string? Next { get; set; }                       // the first number that is not on GitHub yet
    }

    const string Numbered = "webbloom-shops-";                  // the batches: webbloom-shops-01, webbloom-shops-02, …
    const long MaxDownload = 1_000_000_000, MaxShop = 400_000_000, MaxFile = 60_000_000;
    readonly string owner = config["Shops:Owner"] ?? "bilalbaddah23";
    readonly string address = config["Shops:Download"] ?? "https://codeload.github.com/{owner}/{repo}/zip/HEAD";
    static readonly HttpClient http = new() { Timeout = TimeSpan.FromMinutes(30), DefaultRequestHeaders = { { "User-Agent", "WebBloom" } } };
    readonly Lock gate = new();
    public Job? Current { get; private set; }

    // Accepts "webbloom-shops-01", "owner/webbloom-shops-01" and the address of the repository, or several of them
    // with a space or a comma in between.
    public string? Start(string? source, string? only = null, bool restore = false, bool replace = false)
    {
        var repos = new List<string>();
        foreach (var part in (source ?? "").Split([' ', ',', ';', '\n', '\r', '\t'], StringSplitOptions.RemoveEmptyEntries))
        {
            var m = Regex.Match(part, @"^(?:(?:https?://)?(?:www\.)?github\.com/)?(?:([A-Za-z0-9-]+)/)?([A-Za-z0-9._-]{1,100}?)(?:\.git)?(?:/.*)?$");
            if (!m.Success || m.Groups[2].Value is "." or "..") return $"“{(part.Length > 60 ? part[..60] + "…" : part)}” is not the name of a GitHub repository. Write it like this: webbloom-shops-01.";
            if (m.Groups[1].Success && !m.Groups[1].Value.Equals(owner, StringComparison.OrdinalIgnoreCase)) return $"Only repositories of {owner} can be added.";
            if (!repos.Contains(m.Groups[2].Value, StringComparer.OrdinalIgnoreCase)) repos.Add(Known(m.Groups[2].Value));
        }
        if (repos.Count == 0) return "Write the name of a GitHub repository, for example webbloom-shops-01.";
        return Begin(new() { Source = string.Join(' ', repos), Repo = repos[0] }, async job =>
        {
            for (var n = 0; n < repos.Count; n++)
            {
                job.Repo = repos[n];
                try { await Run(job, repos.Count == 1 ? "" : $"{repos[n]} ({n + 1} of {repos.Count}): ", only, restore, replace); }
                // One wrong name doesn't stop the others.
                catch (Exception e) when (repos.Count > 1) { job.Problems.Enqueue($"{repos[n]}: {Explain(e, job)}"); }
            }
        });
    }

    // Everything that is new: the numbered batches one after the other, and other repositories that were added before.
    // A repository that didn't change since the last time is not downloaded again.
    public string? StartAll() => Begin(new() { Source = "", Repo = "GitHub", Step = "Looking for new shops" }, async job =>
    {
        var changed = new List<string>();
        async Task<bool> Look(string repo)
        {
            job.Repo = repo;
            job.Step = $"Looking at {repo}";
            var before = Total(job);
            try { return await Run(job, repo + ": ", null, false, false, onlyNew: true); }
            catch (InvalidDataException e) { job.Problems.Enqueue($"{repo}: {Explain(e, job)}"); return true; }
            finally { if (Total(job) > before) { changed.Add(repo); job.Source = string.Join(' ', changed); } }
        }
        // Three numbers in a row that don't exist: that was the last one.
        for (int n = 1, missing = 0; missing < 3; n++)
        {
            var repo = Known($"{Numbered}{n:00}");
            if (await Look(repo)) (missing, job.Next) = (0, null);
            else { missing++; job.Next ??= repo; }
        }
        foreach (var repo in catalog.Repos().Where(r => !Regex.IsMatch(r, $@"^{Numbered}\d+$", RegexOptions.IgnoreCase))) await Look(repo);
    });

    // GitHub doesn't mind capital letters, so a repository keeps the spelling it was added with.
    string Known(string repo) => catalog.Repos().Find(r => r.Equals(repo, StringComparison.OrdinalIgnoreCase)) ?? repo;

    string? Begin(Job job, Func<Job, Task> work)
    {
        lock (gate)
        {
            if (Current is { Running: true }) return $"Still working on {Current.Repo}. Wait until it is done.";
            Current = job;
        }
        _ = Task.Run(async () =>
        {
            try { await work(job); }
            catch (Exception e) { job.Error = Explain(e, job); }
            job.Running = false;
        });
        return null;
    }

    string Explain(Exception e, Job job)
    {
        log.LogError(e, "Import of {Repo} failed", job.Repo);
        return e switch
        {
            InvalidDataException => e.Message,
            HttpRequestException or TaskCanceledException => "GitHub didn't answer. Try again in a minute.",
            UnauthorizedAccessException => "The site can't write to its shops folder. Run the install script again to fix the permissions.",
            IOException when Files.Free(catalog.Root) < 50_000_000 => Files.Full,
            _ => "Something went wrong: " + e.Message,
        };
    }

    // Downloads one repository and puts its shops online. With onlyNew it answers false when there is no such
    // repository, and nothing happens when it is still the version from the last time.
    async Task<bool> Run(Job job, string progress, string? only, bool restore, bool replace, bool onlyNew = false)
    {
        var before = (Added: job.Added.Count, Updated: job.Updated.Count, Problems: job.Problems.Count, All: Total(job));
        var same = 0;
        string? version;
        Directory.CreateDirectory(catalog.Root);
        var zip = Path.Combine(catalog.Root, $"download-{Guid.NewGuid():N}.zip");
        try
        {
            if (!onlyNew) job.Step = progress + "Downloading from GitHub";
            using var ask = new HttpRequestMessage(HttpMethod.Get, address.Replace("{owner}", owner).Replace("{repo}", job.Repo));
            if (onlyNew && catalog.Fetched(job.Repo) is { } known) ask.Headers.TryAddWithoutValidation("If-None-Match", known);
            using (var response = await http.SendAsync(ask, HttpCompletionOption.ResponseHeadersRead))
            {
                if (onlyNew && response.StatusCode is System.Net.HttpStatusCode.NotFound) return false;
                if (onlyNew && response.StatusCode is System.Net.HttpStatusCode.NotModified) return true;
                if (response.StatusCode == System.Net.HttpStatusCode.NotFound)
                    throw new InvalidDataException($"GitHub has no public repository called {job.Repo}. Check the name, and make it public (Settings > General > Change visibility).");
                if (!response.IsSuccessStatusCode) throw new InvalidDataException($"GitHub answered with error {(int)response.StatusCode}. Try again in a minute.");
                version = response.Headers.ETag?.ToString();
                await using var from = await response.Content.ReadAsStreamAsync();
                await using var to = File.Create(zip);
                var buffer = new byte[128 * 1024];
                long total = 0;
                for (int n; (n = await from.ReadAsync(buffer)) > 0;)
                {
                    await to.WriteAsync(buffer.AsMemory(0, n));
                    if ((total += n) > MaxDownload) throw new InvalidDataException("This repository is bigger than 1 GB. Split the shops over two repositories.");
                    job.Step = $"{progress}Downloading from GitHub, {total / 1_000_000} MB";
                }
            }
            job.Step = progress + "Unpacking";
            using var archive = ZipFile.OpenRead(zip);
            same = Unpack(job, archive, progress, only, restore, replace, onlyNew);
        }
        finally
        {
            try { File.Delete(zip); } catch (Exception e) when (e is IOException or UnauthorizedAccessException) { }
        }
        // A shop that could not be added is tried again the next time.
        if (only is null) catalog.SetFetched(job.Repo, job.Problems.Count == before.Problems ? version : null);
        if (Total(job) + same == before.All)
            throw new InvalidDataException(only is null ? "No shops found. A shop is a folder with shop.json and photos, or with its own index.html." : "This shop is no longer in the repository.");
        log.LogInformation("Import of {Repo}: {Added} added, {Updated} updated, {Problems} problems", job.Repo, job.Added.Count - before.Added, job.Updated.Count - before.Updated, job.Problems.Count - before.Problems);
        return true;
    }

    static int Total(Job job) => job.Added.Count + job.Updated.Count + job.Deleted.Count + job.Kept.Count + job.Problems.Count;

    // Answers how many shops were left alone because they are the same as before.
    int Unpack(Job job, ZipArchive archive, string progress, string? only, bool restore, bool replace, bool onlyNew)
    {
        var same = 0;
        // GitHub writes the commit into the zip comment and puts everything in one folder.
        var commit = Regex.IsMatch(archive.Comment, "^[0-9a-f]{40}$") ? archive.Comment : null;
        var files = archive.Entries.Where(e => e.Name.Length > 0 && e.FullName.Contains('/'))
            .Select(e => (Entry: e, Path: e.FullName[(e.FullName.IndexOf('/') + 1)..])).Where(f => Safe(f.Path)).ToList();
        var shops = FindShops([.. files.Select(f => f.Path)]);
        var names = new HashSet<string>();
        foreach (var (path, home) in shops)
        {
            var folder = home.Length == 0 ? job.Repo : home[(home.LastIndexOf('/') + 1)..];
            var slug = ShopReader.Slug(folder);
            if (only is not null && slug != only) continue;
            if (!ShopCatalog.GoodName(slug)) { job.Problems.Enqueue($"{folder}: this folder name can't be used as a web address."); continue; }
            if (!names.Add(slug)) { job.Problems.Enqueue($"{slug}: this folder name is there twice."); continue; }
            var known = catalog.Find(slug);
            if (known is not null && known.Repo != job.Repo) { job.Problems.Enqueue($"{slug}: there is already a shop with this name{(known.Repo.Length > 0 ? ", from " + known.Repo : "")}."); continue; }
            if (onlyNew && commit is not null && known?.Commit == commit) { same++; continue; }
            // Work that was done in the editor is only replaced on purpose, and a client's website never is.
            if (known is { Real: true } || known is { Edited: not null } && !(replace && only == slug)) { job.Kept.Enqueue(slug); continue; }
            if (!restore && only is null && catalog.WasDeleted(job.Repo, slug)) { job.Deleted.Enqueue(slug); continue; }
            if (Files.Free(catalog.Root) < Files.Reserve) throw new InvalidDataException(Files.Full);
            job.Step = progress.Length > 0 ? progress + "Adding" : $"Adding {slug}";
            var target = catalog.NewFolder(slug);
            var root = Path.Combine(catalog.Root, target);
            try
            {
                var prefix = path.Length == 0 ? "" : path + "/";
                long left = MaxShop;
                // For Windows "Rose.jpg" and "rose.jpg" are the same file, so only the first one is used.
                var there = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                foreach (var (entry, name) in files.Where(f => f.Path.StartsWith(prefix, StringComparison.Ordinal)))
                    if (ShopSite.TypeOf(name) is not null && there.Add(name)) Extract(entry, Path.Combine(root, name[prefix.Length..].Replace('/', Path.DirectorySeparatorChar)), ref left);
                if (OlderShop.IsProgram(root)) OlderShop.Replace(root);
                (catalog.Put(slug, job.Repo, path, commit, target, ShopReader.Info(root, slug)) ? job.Added : job.Updated).Enqueue(slug);
            }
            catch (InvalidDataException e)
            {
                Files.TryDeleteFolder(root);
                job.Problems.Enqueue($"{slug}: {e.Message}");
            }
        }
        return same;
    }

    static readonly Regex device = new(@"^(con|prn|aux|nul|com\d|lpt\d)(\.|$)", RegexOptions.IgnoreCase);
    static bool Safe(string path) => path.Length is > 0 and < 180 && path.Split('/').All(p =>
        p.Length > 0 && p[0] != '.' && p[^1] is not ('.' or ' ') && !p.Any(c => c < 32 || "\\:*?\"<>|".Contains(c)) && !device.IsMatch(p) && p != "node_modules");

    // Every folder with shop.json is a shop. So is a folder with index.html, unless it is a page of another shop
    // or only the list of shops at the top of the repository. The first shops are programs: src/Content/catalog.json
    // and src/wwwroot, often with a finished copy in publish. "Home" is the folder that gives the shop its name.
    static List<(string Path, string Home)> FindShops(List<string> files)
    {
        static string Parent(string path) => path.Contains('/') ? path[..path.LastIndexOf('/')] : "";
        static bool Under(string path, string folder) => folder.Length == 0 || path.StartsWith(folder + "/", StringComparison.Ordinal);
        var data = files.Where(f => Path.GetFileName(f) == "shop.json").Select(Parent).ToHashSet();
        var pages = files.Where(f => Path.GetFileName(f) == "index.html").Select(Parent).Where(p => !data.Contains(p) && !data.Any(d => Under(p, d))).ToHashSet();
        if (pages.Contains("") && data.Count + pages.Count > 1 && !files.Any(f => !f.Contains('/') && (f.EndsWith(".css") || f.EndsWith(".js")))) pages.Remove("");
        var programs = files.Where(f => f.EndsWith("/Content/catalog.json")).Select(f => Parent(Parent(f))).Where(p => files.Any(f => f.StartsWith(p + "/wwwroot/", StringComparison.Ordinal)))
            .GroupBy(Parent).Where(g => !data.Any(d => Under(g.Key, d) || Under(d, g.Key))).Select(g => (Path: g.Max(StringComparer.Ordinal)!, Home: g.Key)).ToList();
        return [.. data.Concat(pages.Where(p => !pages.Any(o => o != p && Under(p, o)) && !programs.Any(m => Under(p, m.Home)))).Select(p => (p, p)).Concat(programs).OrderBy(s => s.Item1, StringComparer.Ordinal)];
    }

    static void Extract(ZipArchiveEntry entry, string target, ref long left)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(target)!);
        using var from = entry.Open();
        using var to = new FileStream(target, FileMode.CreateNew);
        var buffer = new byte[64 * 1024];
        long size = 0;
        for (int n; (n = from.Read(buffer)) > 0; to.Write(buffer, 0, n))
            if ((size += n) > MaxFile || (left -= n) < 0) throw new InvalidDataException("The files of this shop are too big.");
    }
}
