using System.Net;
using System.Net.Mail;
using System.Security.Cryptography;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.RegularExpressions;

var editor = args.Contains("--local-editor", StringComparer.Ordinal);
var builder = WebApplication.CreateBuilder(args.Where(a => a != "--local-editor").ToArray());
if (editor)
{
    if (Environment.GetEnvironmentVariable("ASPNETCORE_IIS_PHYSICAL_PATH") != null ||
        Environment.GetEnvironmentVariable("ASPNETCORE_PORT") != null ||
        System.Diagnostics.Process.GetCurrentProcess().ProcessName.Equals("w3wp", StringComparison.OrdinalIgnoreCase))
        throw new InvalidOperationException("Run the local editor separately from IIS.");
    builder.WebHost.ConfigureKestrel(server => server.Listen(IPAddress.Loopback, 5274));
}
var app = builder.Build();
var root = app.Environment.ContentRootPath;
var file = Path.Combine(root, "Content", "profile.json");
var template = File.ReadAllText(Path.Combine(root,"Content","home.html"));
var options = new JsonSerializerOptions(JsonSerializerDefaults.Web) { WriteIndented = true };
var writeLock = new object();
ReadProfile();

(string raw, Profile profile, string version) ReadProfile()
{
    using var stream = new FileStream(file, FileMode.Open, FileAccess.Read, FileShare.Read | FileShare.Delete);
    using var reader = new StreamReader(stream);
    var raw = reader.ReadToEnd();
    var profile = JsonSerializer.Deserialize<Profile>(raw,options);
    if (profile is null || !profile.Valid()) throw new InvalidDataException("Invalid portfolio content.");
    return (raw, profile, Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(raw))));
}

app.Use(async (ctx,next) => {
    var h = ctx.Response.Headers;
    h["Content-Security-Policy"] = "default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'";
    h["X-Content-Type-Options"]="nosniff";
    h["Referrer-Policy"]="strict-origin-when-cross-origin";
    h.CacheControl = "no-cache";
    if(editor){
        var r=ctx.Request;
        if(r.Host.Value!="127.0.0.1:5274" || ctx.Connection.RemoteIpAddress is not { } ip ||
           !IPAddress.IsLoopback(ip) || ctx.Connection.LocalPort!=5274 ||
           r.Headers.ContainsKey("X-Forwarded-For") || r.Headers.ContainsKey("Forwarded")){
            ctx.Response.StatusCode=403;
            return;
        }
    }
    await next();
});
app.UseStaticFiles();
app.MapGet("/", () => {
    var p = ReadProfile().profile;
    var names=p.Name.Trim().Split(' ',2,StringSplitOptions.RemoveEmptyEntries);
    var fields=new Dictionary<string,string>{
        {"name",p.Name},{"first",names[0]},{"last",names.ElementAtOrDefault(1)??""},
        {"intro",p.Intro},{"role",p.Role},{"email",p.Email},{"github",p.Github},{"linkedin",p.Linkedin}
    };
    return Results.Content(Regex.Replace(template,@"\{\{(\w+)\}\}",m=>HtmlEncoder.Default.Encode(fields[m.Groups[1].Value])),"text/html", Encoding.UTF8);
});
app.MapGet("/profile", (HttpResponse res)=>{
    var entry=ReadProfile();
    res.Headers.ETag = $"\"{entry.version}\"";
    return Results.Json(entry.profile);
});
app.MapGet("/cv",()=>Results.File(Path.Combine(root,"Content","cv.html"),"text/html; charset=utf-8"));
if(editor)
{
    app.MapGet("/admin",()=>Results.File(Path.Combine(root,"Content","admin.html"),"text/html; charset=utf-8"));
    app.MapPut("/admin/profile", async (HttpRequest request) => {
        if(request.Headers.Origin!="http://127.0.0.1:5274" || !request.HasJsonContentType())
            return Results.StatusCode(403);
        if(request.ContentLength is null or > 150000) return Results.StatusCode(413);
        Profile? data;
        try { data=await request.ReadFromJsonAsync<Profile>(); }
        catch(JsonException){return Results.BadRequest();}
        if(data is null || !data.Valid()) return Results.BadRequest();
        lock(writeLock){
            var entry=ReadProfile();
            if(request.Headers.IfMatch.ToString()!=$"\"{entry.version}\"") return Results.Conflict();
            var backup=Directory.CreateDirectory(Path.Combine(root,"App_Data"));
            File.WriteAllText(Path.Combine(backup.FullName,"previous.json"),entry.raw);
            var temp=file+".tmp";
            File.WriteAllText(temp,JsonSerializer.Serialize(data,options)+Environment.NewLine);
            File.Move(temp,file,true);
            return Results.Ok(new{version=ReadProfile().version});
        }
    });
}
app.Run();

record Project(string Title,string Company,string Summary,string Details,string Stack,string Link,string Art);
record Role(string Title,string Company,string Period,string Description);
record Skill(string Category,string Items);
record Profile(string Name,string Role,string Intro,string Email,string Github,string Linkedin,string About,
    string Education,string School,string Years,string Coursework,string Languages,Project[] Projects,Role[] Experience,Skill[] Skills)
{
    static bool Text(string? value,int limit=3000)=>!string.IsNullOrWhiteSpace(value)&&value.Length<=limit;
    static bool Link(string? url)=>Text(url,500)&&Uri.TryCreate(url,UriKind.Absolute,out var u)&&
        u.Scheme==Uri.UriSchemeHttps&&!string.IsNullOrEmpty(u.Host)&&u.UserInfo.Length==0;
    public bool Valid()=>Text(Name,70)&&Text(Role,100)&&Text(Intro,350)&&Text(Email,200)&&
        MailAddress.TryCreate(Email,out var mail)&&mail.Address==Email&&!Email.Any(c=>"?&#%".Contains(c))&&
        Link(Github)&&Link(Linkedin)&&Text(About)&&Text(Education)&&Text(School)&&Text(Years)&&
        Text(Coursework)&&Text(Languages)&&
        Projects is {Length:>0 and <=30}&&Projects.All(x=>x!=null&&Text(x.Title)&&Text(x.Company)&&Text(x.Summary)&&Text(x.Details)&&Text(x.Stack)&&
            (x.Link==""||Link(x.Link))&&x.Art is "banking" or "messages" or "web")&&
        Experience is {Length:>0 and <=30}&&Experience.All(x=>x!=null&&Text(x.Title)&&Text(x.Company)&&Text(x.Period)&&Text(x.Description))&&
        Skills is {Length:>0 and <=30}&&Skills.All(x=>x!=null&&Text(x.Category)&&Text(x.Items));
}
