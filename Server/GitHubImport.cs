using System.IO.Compression;
using System.Text.RegularExpressions;

// Downloads a repository from the owner's GitHub account and puts every shop in it online.
sealed class GitHubImport(ShopCatalog catalog, IConfiguration config, ILogger<GitHubImport> log)
{
    public sealed class Job
    {
        public required string Repo { get; init; }
        public string Step { get; set; } = "Starting";
        public bool Running { get; set; } = true;
        public string? Error { get; set; }
        public List<string> Added { get; } = [];
        public List<string> Updated { get; } = [];
        public List<string> Deleted { get; } = [];
        public List<string> Kept { get; } = [];     // changed in the dashboard, so not replaced
        public List<string> Problems { get; } = [];
    }

    const long MaxDownload = 1_000_000_000, MaxShop = 400_000_000, MaxFile = 60_000_000;
    readonly string owner = config["Shops:Owner"] ?? "bilalbaddah23";
    readonly string address = config["Shops:Download"] ?? "https://codeload.github.com/{owner}/{repo}/zip/HEAD";
    static readonly HttpClient http = new() { Timeout = TimeSpan.FromMinutes(30), DefaultRequestHeaders = { { "User-Agent", "WebBloom" } } };
    readonly Lock gate = new();
    public Job? Current { get; private set; }

    // Accepts "webbloom-shops-01", "owner/webbloom-shops-01" and the address of the repository.
    public string? Start(string? source, string? only = null, bool restore = false, bool replace = false)
    {
        var m = Regex.Match(source?.Trim() ?? "", @"^(?:(?:https?://)?(?:www\.)?github\.com/)?(?:([A-Za-z0-9-]+)/)?([A-Za-z0-9._-]{1,100}?)(?:\.git)?(?:/.*)?$");
        if (!m.Success || m.Groups[2].Value is "." or "..") return "Write the name of a GitHub repository, for example webbloom-shops-01.";
        if (m.Groups[1].Success && !m.Groups[1].Value.Equals(owner, StringComparison.OrdinalIgnoreCase)) return $"Only repositories of {owner} can be added.";
        lock (gate)
        {
            if (Current is { Running: true }) return $"Still working on {Current.Repo}. Wait until it is done.";
            Current = new() { Repo = m.Groups[2].Value };
        }
        var job = Current;
        _ = Task.Run(async () =>
        {
            try { await Run(job, only, restore, replace); }
            catch (Exception e)
            {
                log.LogError(e, "Import of {Repo} failed", job.Repo);
                job.Error ??= e switch
                {
                    InvalidDataException => e.Message,
                    HttpRequestException or TaskCanceledException => "GitHub didn't answer. Try again in a minute.",
                    UnauthorizedAccessException => "The site can't write to its shops folder. Run the install script again to fix the permissions.",
                    IOException when Free() < 50_000_000 => "The server disk is full.",
                    _ => "Something went wrong: " + e.Message,
                };
            }
            finally { job.Running = false; }
        });
        return null;
    }

    long Free()
    {
        try { return new DriveInfo(Path.GetPathRoot(Path.GetFullPath(catalog.Root))!).AvailableFreeSpace; }
        catch (Exception e) when (e is IOException or ArgumentException or UnauthorizedAccessException) { return long.MaxValue; }
    }

    async Task Run(Job job, string? only, bool restore, bool replace)
    {
        Directory.CreateDirectory(catalog.Root);
        var zip = Path.Combine(catalog.Root, $"download-{Guid.NewGuid():N}.zip");
        try
        {
            job.Step = "Downloading from GitHub";
            using (var response = await http.GetAsync(address.Replace("{owner}", owner).Replace("{repo}", job.Repo), HttpCompletionOption.ResponseHeadersRead))
            {
                if (response.StatusCode == System.Net.HttpStatusCode.NotFound)
                    throw new InvalidDataException($"GitHub has no public repository called {job.Repo}. Check the name, and make it public (Settings > General > Change visibility).");
                if (!response.IsSuccessStatusCode) throw new InvalidDataException($"GitHub answered with error {(int)response.StatusCode}. Try again in a minute.");
                await using var from = await response.Content.ReadAsStreamAsync();
                await using var to = File.Create(zip);
                var buffer = new byte[128 * 1024];
                long total = 0;
                for (int n; (n = await from.ReadAsync(buffer)) > 0;)
                {
                    await to.WriteAsync(buffer.AsMemory(0, n));
                    if ((total += n) > MaxDownload) throw new InvalidDataException("This repository is bigger than 1 GB. Split the shops over two repositories.");
                    job.Step = $"Downloading from GitHub, {total / 1_000_000} MB";
                }
            }
            job.Step = "Unpacking";
            using var archive = ZipFile.OpenRead(zip);
            Unpack(job, archive, only, restore, replace);
        }
        finally
        {
            try { File.Delete(zip); } catch (Exception e) when (e is IOException or UnauthorizedAccessException) { }
        }
        if (job.Added.Count + job.Updated.Count == 0 && job.Problems.Count + job.Deleted.Count + job.Kept.Count == 0)
            job.Error = only is null ? "No shops found. A shop is a folder with shop.json and photos, or with its own index.html." : "This shop is no longer in the repository.";
        job.Step = "Done";
        log.LogInformation("Import of {Repo}: {Added} added, {Updated} updated, {Problems} problems", job.Repo, job.Added.Count, job.Updated.Count, job.Problems.Count);
    }

    void Unpack(Job job, ZipArchive archive, string? only, bool restore, bool replace)
    {
        // GitHub writes the commit into the zip comment and puts everything in one folder.
        var commit = Regex.IsMatch(archive.Comment, "^[0-9a-f]{40}$") ? archive.Comment : null;
        var files = archive.Entries.Where(e => e.Name.Length > 0 && e.FullName.Contains('/'))
            .Select(e => (Entry: e, Path: e.FullName[(e.FullName.IndexOf('/') + 1)..])).Where(f => Safe(f.Path)).ToList();
        var shops = FindShops([.. files.Select(f => f.Path)]);
        var names = new HashSet<string>();
        foreach (var path in shops)
        {
            var folder = path.Length == 0 ? job.Repo : path[(path.LastIndexOf('/') + 1)..];
            var slug = ShopReader.Slug(folder);
            if (only is not null && slug != only) continue;
            if (!ShopCatalog.GoodName(slug)) { job.Problems.Add($"{folder}: this folder name can't be used as a web address."); continue; }
            if (!names.Add(slug)) { job.Problems.Add($"{slug}: this folder name is there twice."); continue; }
            var known = catalog.Find(slug);
            if (known is not null && known.Repo != job.Repo) { job.Problems.Add($"{slug}: there is already a shop with this name{(known.Repo.Length > 0 ? ", from " + known.Repo : "")}."); continue; }
            // Work that was done in the editor is only replaced on purpose, and a client's website never is.
            if (known is { Real: true } || known is { Edited: not null } && !(replace && only == slug)) { job.Kept.Add(slug); continue; }
            if (!restore && only is null && catalog.WasDeleted(job.Repo, slug)) { job.Deleted.Add(slug); continue; }
            job.Step = $"Adding {slug}";
            var target = catalog.NewFolder(slug);
            var root = Path.Combine(catalog.Root, target);
            try
            {
                var prefix = path.Length == 0 ? "" : path + "/";
                long left = MaxShop;
                foreach (var (entry, name) in files.Where(f => f.Path.StartsWith(prefix, StringComparison.Ordinal)))
                    if (ShopSite.TypeOf(name) is not null) Extract(entry, Path.Combine(root, name[prefix.Length..].Replace('/', Path.DirectorySeparatorChar)), ref left);
                (catalog.Put(slug, job.Repo, path, commit, target, ShopReader.Info(root, slug)) ? job.Added : job.Updated).Add(slug);
            }
            catch (InvalidDataException e)
            {
                Files.TryDeleteFolder(root);
                job.Problems.Add($"{slug}: {e.Message}");
            }
        }
    }

    static readonly Regex device = new(@"^(con|prn|aux|nul|com\d|lpt\d)(\.|$)", RegexOptions.IgnoreCase);
    static bool Safe(string path) => path.Length is > 0 and < 180 && path.Split('/').All(p =>
        p.Length > 0 && p[0] != '.' && p[^1] is not ('.' or ' ') && !p.Any(c => c < 32 || "\\:*?\"<>|".Contains(c)) && !device.IsMatch(p) && p != "node_modules");

    // Every folder with shop.json is a shop. So is a folder with index.html, unless it is a page of another shop
    // or only the list of shops at the top of the repository.
    static List<string> FindShops(List<string> files)
    {
        static string Parent(string path) => path.Contains('/') ? path[..path.LastIndexOf('/')] : "";
        static bool Under(string path, string folder) => folder.Length == 0 || path.StartsWith(folder + "/", StringComparison.Ordinal);
        var data = files.Where(f => Path.GetFileName(f) == "shop.json").Select(Parent).ToHashSet();
        var pages = files.Where(f => Path.GetFileName(f) == "index.html").Select(Parent).Where(p => !data.Contains(p) && !data.Any(d => Under(p, d))).ToHashSet();
        if (pages.Contains("") && data.Count + pages.Count > 1 && !files.Any(f => !f.Contains('/') && (f.EndsWith(".css") || f.EndsWith(".js")))) pages.Remove("");
        return [.. data.Concat(pages.Where(p => !pages.Any(o => o != p && Under(p, o)))).OrderBy(p => p, StringComparer.Ordinal)];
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
