# Bilal Baddah · bilalbaddah.com

An ASP.NET Core 10 portfolio with a local editing dashboard. The public site and printable CV read the same profile. The WebGL sculpture, fallback image, fonts and scripts are hosted with the site. No database, external scripts, API keys or Node.js installation are needed to run the site.

## Preview and edit

From the repository root on a trusted computer with the .NET 10 SDK (or compatible SDK with the .NET 10 runtime), run the following PowerShell commands.

```powershell
$env:DOTNET_GENERATE_ASPNET_CERTIFICATE = 'false'
dotnet run --no-launch-profile -- --local-editor
```

Alternatively, run `./Start-Portfolio.ps1`. Stop the process with Ctrl+C when finished.

- [Portfolio](http://127.0.0.1:5274/) · Drag the sculpture or focus it and use the arrow keys. Home resets its orientation. Motion and theme choices stay in the browser.
- [Dashboard](http://127.0.0.1:5274/admin) · Edit the profile, projects, roles, skills, education and contact information. Use **Save changes** to write all sections to `Content/profile.json`. Refresh other tabs after saving. The editor keeps the previous version at `App_Data/previous.json`. Restore it by copying it over the profile with the editor stopped.
- [CV](http://127.0.0.1:5274/cv) · Choose **Print / Save PDF**. The original private PDF is excluded. For a clean copy use A4 and disable browser headers and footers.

All profile fields are public. Keep confidential client details and secrets out of this file. Model changes to job titles, dates and narrative descriptions must be reviewed together. Git tracks the profile, so commit edits you want to take to another machine.

### Access model

The normal application has no admin or save routes. The editor is a separate, explicitly launched mode bound to `127.0.0.1:5274`. It checks host, client address, write origin and content version. It does not ask for a password. Anyone with access to that computer can use it while it runs. Keep the port local, never proxy it through IIS or a tunnel, and close it when done. The public site does not need write access.

## Clone and prepare IIS files

Once the GitHub repository is chosen and populated, use its actual clone URL. Run the following on the Windows build machine or remote desktop with Git and the SDK installed. The publish command only creates a local build directory. It does not modify IIS.

```powershell
$repo = Read-Host 'GitHub clone URL'
git clone $repo bilal-portfolio
Set-Location bilal-portfolio
$env:DOTNET_GENERATE_ASPNET_CERTIFICATE = 'false'
dotnet publish -c Release -o ../bilal-release
```

Keep the source checkout and Git history outside the IIS web root. Verify that `bilal-release` contains `web.config`, `Portfolio.dll`, `Content` and `wwwroot`. For a read-only local preview run the following from the release directory.

```powershell
dotnet Portfolio.dll --urls http://127.0.0.1:5285
```

### When deployment is approved

1. Confirm that IIS is enabled on the destination Windows server. Install the matching [ASP.NET Core 10 Hosting Bundle](https://learn.microsoft.com/en-us/aspnet/core/host-and-deploy/iis/hosting-bundle?view=aspnetcore-10.0) after IIS and follow the Microsoft restart guidance.
2. Copy the release to a dedicated, versioned directory. Create a dedicated application pool with **No Managed Code** and grant its identity read and execute access to the directory. Point the IIS site at the release directory containing `web.config`. Keep the generated in-process configuration without editor arguments.
3. Check existing sites and bindings before changing anything. Configure a host binding for `bilalbaddah.com` with an approved matching TLS certificate. Enable SNI if the server shares its HTTPS address. Configure DNS to the approved server and HTTP-to-HTTPS redirection once HTTPS works. This repository contains no certificate or DNS changes.
4. Verify the home page, CV, assets, email link and project details over HTTPS. Check that `/admin` returns 404. Keep the previous release for rollback by switching back to its folder.

For future edits, run the dashboard from the source checkout, commit the profile, rebuild and publish to a fresh release directory. Running the editor from an active release directory would change the live profile immediately and those edits could be lost on the next release.

See [Microsoft’s IIS hosting guide](https://learn.microsoft.com/en-us/aspnet/core/host-and-deploy/iis/?view=aspnetcore-10.0).

## Development

- `Program.cs` handles the public pages, local editor, validation, version checks and backup.
- `Content/` contains HTML and the public profile. `wwwroot/` contains CSS, JavaScript, fonts, licenses and images.
- `src/form.mjs` defines the knot geometry and shading. `src/sculpture.mjs` handles WebGL rendering, rotation and accessible controls. Use `npm ci` then `npm run build` to regenerate `wwwroot/sculpture.js` after changing these sources. The checked-in WebP is a static rendering of the same mesh.
- To test the release with Node.js 22 or newer, stop the preview to free ports 5274 and 5285. Run `dotnet publish -c Release` then `node tests/smoke.mjs`. The test uses a temporary copy. An optional first argument selects a different publish directory.
