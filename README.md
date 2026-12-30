# bilalbaddah.com

WebBloom's demo shops, and the private dashboard behind them. ASP.NET Core 10 on IIS, without a database.

| Address | What it is |
| --- | --- |
| `/shop-name/` | A demo shop. Everyone with the link can open it. Search engines are asked not to list it |
| `/admin` | The dashboard. Only the owner can sign in |
| `/` | Goes to the dashboard |

## Add shops

1. Put the shops in a **public** repository of `bilalbaddah23`, one folder for each shop. The folder name becomes the address, so `rose-boutique/` opens at `bilalbaddah.com/rose-boutique`.
2. In the dashboard, write the name of the repository and press **Add**. Adding the same repository again updates its shops and keeps their status, notes and visits.

A shop is a folder with either:

- `shop.json` and `photos/`. It is shown in the WebBloom design.
- ready-made pages with their own `index.html`. They are shown as they are, so their links must be relative.

### shop.json

Only `name` and `products` are needed. Anything else can be left out.

```json
{
  "name": "Rose Boutique", "name_ar": "روز بوتيك",
  "sells": "Dresses and shoes", "sells_ar": "فساتين وأحذية",
  "look": "soft",
  "colors": { "main": "#c2185b", "background": "#fff7f9" },
  "logo": "photos/logo.png", "hero": "photos/1.jpg",
  "tagline": "New dresses every week", "about": "A small shop in Tyre.",
  "city": "Tyre", "address": "Main street", "map": "https://maps.app.goo.gl/…", "hours": "Every day 10:00 to 20:00",
  "instagram": "rose.boutique", "whatsapp": "03 123 456", "phone": "03 123 456",
  "delivery": "All Lebanon, $4", "payment": "Cash on delivery", "exchange": "Within 3 days", "currency": "USD",
  "products": [
    {
      "id": "red-dress", "name": "Red dress", "name_ar": "فستان أحمر", "type": "Dresses", "type_ar": "فساتين",
      "price": 45, "old_price": 60, "price_is_demo": true, "sizes": ["S", "M", "L"], "colors": ["red", "black"],
      "text": "Long dress with a belt.", "photos": ["photos/1.jpg", "photos/2.jpg"], "post": "https://www.instagram.com/p/…"
    }
  ],
  "research": { "followers": 21000, "domain_idea": "roseboutique.com", "personal_line": "I loved the red dress", "missing": ["opening hours"] }
}
```

- `look` is `bold`, `soft` or `clean`.
- `price_is_demo` shows “demo price” beside the price.
- `research` is only for the dashboard. It is never sent to visitors.
- Mistakes don't stop a shop. The dashboard lists them under **More**, for example a missing photo or a product without a price.

## The shop design

`Shop/` holds one design with three looks: `page.html`, `shop.js` and `shop.css` are shared, and each look adds its own CSS file. Every shop has search, filters, sorting, saved items, a bag, quick add, photo zoom, English and Arabic, and orders by WhatsApp or Instagram. There is no online payment. The fonts are free ([licences](Shop/fonts/OFL.txt)) and are served by the site itself.

## Dashboard

- **Shops**: add and update shops, set a status, write notes, send the first message, delete.
- **Old websites**: the older websites on the same server. Tick them and press Delete.
- **Settings**: the message for new shops, the password, and the date of the security certificate.

Each shop shows how often it was opened since the message was sent. One person counts once per half hour. Robots, link previews and the signed-in owner don't count. No visitor addresses are stored.

### How old websites are deleted

The website itself can't touch other websites on the server. A small helper does that: the same program, started every minute by a scheduled task with `dotnet Portfolio.dll --server-helper helper.json`. It sends the list of websites to the dashboard, checks every requested name against its own list, then removes the IIS website, its app pool, its certificate binding and renewal, and its folder. `helper.json` is on the server and only administrators can change it:

| Setting | What it is |
| --- | --- |
| `exchange` | The folder shared with the website (`requests` and `status`) |
| `sites` | Only websites inside this folder can be deleted |
| `protect` | Names that are never deleted, also as a part of a longer name |
| `extras` | Other old folders that may be deleted |

## Security

- The password is stored as a salted PBKDF2-SHA256 hash (600,000 iterations) in `App_Data/admin.json` on the server, never in Git. A new password signs out every other browser.
- Sign-in works only over HTTPS or from the server itself, with five attempts per address in 15 minutes.
- Shops share the address with the dashboard, so their pages may only load their own files and can't call the dashboard.
- Only repositories of `bilalbaddah23` can be added, and only file types a website needs are unpacked.
- Forgot the password? Open the site folder on the server and run `dotnet Portfolio.dll --set-admin bilaladmin`.

## Run it on your computer

With the .NET 10 SDK, run `./Start-Portfolio.ps1`, or:

```powershell
dotnet run --no-launch-profile -- --set-admin bilaladmin   # once: a local account, kept in App_Data (not in Git)
dotnet run --no-launch-profile --urls http://127.0.0.1:5274
```

Then open <http://127.0.0.1:5274/admin>. Shops are kept in a `shops` folder beside this one.

## Test it

```bash
dotnet publish -c Release -o out
node tests/site.mjs out
```

The test needs Node.js 22. It works in a temporary folder with a pretend GitHub and a pretend Windows server.

## Put it online

Every push to `main` runs `.github/workflows/release.yml`, which builds and tests the site and puts the ready-to-run files on the `release` branch. The install script on the server downloads that branch. It is kept outside this repository. It replaces the program and keeps `App_Data` (account, shop list, visits) and the shops.

## Files

| Path | What is in it |
| --- | --- |
| `Program.cs` | Addresses, sign-in and the dashboard's API |
| `Server/` | Shops, GitHub import, visits, old websites and the server helper |
| `Shop/` | The shop design |
| `Content/`, `wwwroot/` | Sign-in page and dashboard |
