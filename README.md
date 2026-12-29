# Bilal Baddah · bilalbaddah.com

Personal portfolio built with ASP.NET Core 10 and hosted on IIS. It has three public pages and a password-protected dashboard:

| Address | What it is |
| --- | --- |
| `/` | Portfolio: hero, selected work, experience, about, contact |
| `/cv` | Printable CV (Print / Save PDF) |
| `/admin` | Dashboard for editing all content. Only the owner can sign in |

**The site is private by default.** Visitors and search engines only ever get the sign-in page. Everything else (pages, CV, images, scripts) is sent to them only after the owner signs in. To show the portfolio to everyone, switch **Visibility** to Public in the dashboard. The choice is saved in `App_Data/settings.json`.

There is no database and there are no external scripts. Fonts, images and the WebGL sculpture are served by the site itself. On phones and tablets the sculpture is replaced by the matching still image so pages load quickly.

## Dashboard

Sign in at `https://bilalbaddah.com/admin`. In the dashboard you can:

- edit the profile, projects, experience, skills, education and contact details, then press **Save changes**. Changes go live straight away.
- open **Visibility** to make the whole site private (only you, after signing in) or public.
- open **Backups** to load an earlier version. Every save keeps the previous version, up to the last 30.
- open **Security** to change the password. Changing it signs out every other browser.
- download the live `profile.json` so you can commit it to Git.

### Security

- The password is stored only as a salted PBKDF2-SHA256 hash (600,000 iterations) in `App_Data/admin.json` on the server. It is never in Git.
- Sign-in works only over HTTPS, or from the server itself. It has CSRF protection, and each address is limited to 5 attempts per 15 minutes. Failed attempts are logged to the Windows Event Log.
- The session cookie is HttpOnly and SameSite=Lax, and it expires after 4 hours of inactivity. After signing in you return to the page you asked for, as long as it's on this site.
- To reset a forgotten password, open the site folder on the server and run `dotnet Portfolio.dll --set-admin bilaladmin`.

### Where content lives

`Content/profile.json` is the default content shipped with each release. The first save from the dashboard writes `App_Data/profile.json`, and from then on the site uses that file. Deployments never overwrite `App_Data`, so dashboard edits survive updates. To go back to the content in Git, delete `App_Data\profile.json`.

## Run locally

With the .NET 10 SDK, run `./Start-Portfolio.ps1`, or:

```powershell
dotnet run --no-launch-profile -- --set-admin bilaladmin   # once: local account, saved in App_Data (ignored by Git)
dotnet run --no-launch-profile --urls http://127.0.0.1:5274
```

Then open <http://127.0.0.1:5274/> and <http://127.0.0.1:5274/admin>.

## Deploy to IIS

Each push to `main` runs `.github/workflows/release.yml`. The workflow builds and tests the site, then publishes the ready-to-run files to the `release` branch. The server's install script, `install-portfolio.ps1`, is kept outside this repository. It:

1. installs the ASP.NET Core 10 Hosting Bundle if it is missing
2. downloads the `release` branch and mirrors it into `C:\Sites\bilalbaddah.com\site`, keeping `App_Data`
3. creates the `bilalbaddah.com` app pool (No Managed Code) and site, with bindings for `bilalbaddah.com` and `www.bilalbaddah.com`
4. gives the app pool read access to the site and write access to `App_Data` only
5. runs a local health check, then requests the Let's Encrypt certificate with simple-acme once DNS points to the server

After the certificate is installed, the app redirects HTTP to HTTPS and `www` to the bare domain, and sends HSTS.

To build a release by hand: `dotnet publish -c Release -o out`. The output must contain `Portfolio.dll`, `web.config`, `Content` and `wwwroot`.

## Development

- `Program.cs` contains the pages, dashboard API, sign-in, validation, backups and the `--set-admin` command.
- `Content/` holds the HTML templates and the default profile. `wwwroot/` holds CSS, JavaScript, fonts and images.
- `src/` holds the WebGL sculpture source. Run `npm ci` then `npm run build` to regenerate `wwwroot/sculpture.js`.
- Tests (Node.js 22): `dotnet publish -c Release -o out`, then `node tests/smoke.mjs out`. The tests run against a temporary copy, so the release folder is left untouched.
