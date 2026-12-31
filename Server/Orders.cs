using System.Collections.Concurrent;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Threading.RateLimiting;

sealed record OrderLine(string Id, string Name, int Count, decimal? Price, bool? Demo, string? Size, string? Color, string? Photo);
sealed class Order
{
    public required string Code { get; init; }
    public DateTimeOffset At { get; set; }
    public List<OrderLine> Lines { get; set; } = [];
    public string? Name { get; set; }
    public string? Phone { get; set; }
    public string? Area { get; set; }
    public string? Note { get; set; }
    public decimal? Delivery { get; set; }
    public decimal Total { get; set; }
    public string Currency { get; set; } = "USD";
    public bool Done { get; set; }
    public bool? Test { get; set; }     // sent by someone who was signed in to the dashboard
}

// A copy of every order that is sent from a shop, so it isn't lost when the customer never presses Send in WhatsApp.
// Prices are always taken from the shop, not from the browser. Orders are removed after a year.
sealed class Orders(string dataDir, ILogger<Orders> log)
{
    readonly string folder = Path.Combine(dataDir, "orders");
    readonly ConcurrentDictionary<string, List<Order>> known = new();
    readonly Lock gate = new();
    readonly PartitionedRateLimiter<string> perPerson = Limit(12, TimeSpan.FromMinutes(10)), perShop = Limit(300, TimeSpan.FromDays(1));

    static PartitionedRateLimiter<string> Limit(int most, TimeSpan window) => PartitionedRateLimiter.Create<string, string>(key =>
        RateLimitPartition.GetFixedWindowLimiter(key, _ => new() { PermitLimit = most, Window = window, QueueLimit = 0 }));

    List<Order> Of(string slug) => known.GetOrAdd(slug, _ =>
    {
        try { return JsonSerializer.Deserialize<List<Order>>(File.ReadAllText(PathOf(slug)), Files.Json) ?? []; }
        catch (Exception e) when (e is FileNotFoundException or DirectoryNotFoundException) { return []; }
        catch (JsonException e)
        {
            log.LogError(e, "The orders of {Slug} are damaged", slug);
            File.Copy(PathOf(slug), PathOf(slug) + ".damaged", true);
            return [];
        }
    });
    string PathOf(string slug) => Path.Combine(folder, slug + ".json");

    public Order[] All(string slug) { lock (gate) return [.. Of(slug)]; }
    public (int Open, int Total) Count(string slug) { lock (gate) { var all = Of(slug); return (all.Count(o => !o.Done), all.Count); } }

    // Answers the HTTP status.
    public int Add(LiveShop shop, JsonElement sent, string address, bool test)
    {
        string? Text(JsonElement o, string key, int most) => o.TryGetProperty(key, out var v) && v.ValueKind == JsonValueKind.String &&
            Regex.Replace(v.GetString()!, @"[^\S\n]+", " ").Trim() is { Length: > 0 } text ? text.Length > most ? text[..most] : text : null;
        if (sent.ValueKind != JsonValueKind.Object || Text(sent, "code", 12) is not { } code || !Regex.IsMatch(code, @"\A[A-Z0-9]{4,8}\z")) return 400;
        if (!sent.TryGetProperty("items", out var items) || items.ValueKind != JsonValueKind.Array) return 400;
        var data = shop.Data!;
        var order = new Order
        {
            Code = code, At = DateTimeOffset.UtcNow, Name = Text(sent, "name", 60), Phone = Text(sent, "phone", 30), Area = Text(sent, "area", 80), Note = Text(sent, "note", 400),
            Currency = data.Currency, Test = test ? true : null,
        };
        foreach (var item in items.EnumerateArray().Where(i => i.ValueKind == JsonValueKind.Object).Take(60))
        {
            if (Text(item, "id", 80) is not { } id || Array.Find(data.Products, p => p.Id == id) is not { } p) continue;
            var count = item.TryGetProperty("n", out var n) && n.ValueKind == JsonValueKind.Number && n.TryGetInt32(out var number) ? Math.Clamp(number, 1, 99) : 1;
            order.Lines.Add(new(p.Id, p.Name, count, p.Price, p.PriceIsDemo, Text(item, "size", 24), Text(item, "color", 30), p.Photos[0].Src));
        }
        if (order.Lines.Count == 0) return 400;
        var sum = order.Lines.Sum(l => (l.Price ?? 0) * l.Count);
        order.Delivery = data.DeliveryFee is { } fee ? sum >= data.FreeDeliveryFrom ? 0 : fee : null;
        order.Total = sum + (order.Delivery ?? 0);
        if (!perPerson.AttemptAcquire(address).IsAcquired || !perShop.AttemptAcquire(shop.Slug).IsAcquired) return 429;
        Change(shop.Slug, all =>
        {
            // Pressing Send twice doesn't make a second order.
            all.RemoveAll(o => o.Code == code && !o.Done && order.At - o.At < TimeSpan.FromDays(1) || order.At - o.At > TimeSpan.FromDays(365));
            all.Insert(0, order);
            if (all.Count > 2000) all.RemoveRange(2000, all.Count - 2000);
        });
        return 204;
    }

    public void Change(string slug, Action<List<Order>> change)
    {
        lock (gate)
        {
            var next = new List<Order>(Of(slug));
            change(next);
            Files.WriteJson(PathOf(slug), next);
            known[slug] = next;
        }
    }

    public void Forget(IEnumerable<string> slugs)
    {
        lock (gate)
            foreach (var slug in slugs)
            {
                known.TryRemove(slug, out _);
                if (ShopCatalog.GoodName(slug) && File.Exists(PathOf(slug))) File.Delete(PathOf(slug));
            }
    }
}
