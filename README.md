# bilalbaddah.com

WebBloom's websites for small shops, and the private dashboard behind them. ASP.NET Core 10 on IIS, without a database.

| Address | What it is |
| --- | --- |
| `/shop-name/` | A shop. Everyone with the link can open it. Search engines are asked not to list a demo |
| `/admin` | The dashboard for the owner. A client who signs in here only sees their own shop |
| `/admin/edit/shop-name` | Edit a shop, with a live preview |
| `/health` | For an alarm service: `OK`, or an error when something needs the owner |
| `/` | Goes to the dashboard |
| `client-domain.com` | A client's website on their own domain |

## Add shops

1. Put the shops in a **public** repository of `bilalbaddah23`, one folder for each shop. The folder name becomes the address, so `rose-boutique/` opens at `bilalbaddah.com/rose-boutique`.
2. In the dashboard, press **Get all new shops**. It looks at `webbloom-shops-01`, `webbloom-shops-02` and so on until three numbers in a row don't exist, and at every other repository that was added before. What didn't change since the last time is not downloaded again.

For another repository, press **Add by name**. You can write several names with a space in between. A changed repository updates its shops and keeps their status, notes, visits and orders. A shop that was edited in the dashboard, or that is a client's real website, is not replaced, and a deleted shop doesn't come back by itself.

A shop is one of these:

- A folder with `shop.json` and `photos/`. It is shown in the WebBloom design and can be edited.
- A folder with ready-made pages and their own `index.html`. They are shown as they are, so their links must be relative. **Edit → Make it editable** moves the products, photos and contacts into the WebBloom design. The old pages are kept.
- One of the first shops, which were programs with `src/Content/catalog.json`. They become an editable shop when they are added.

A repository with one shop at its top gives the shop its own name. A shop can also be started without GitHub, with **New demo by hand** or **New real website**.

### shop.json

Only `name` and `products` are needed. Anything else can be left out.

```json
{
  "name": "Rose Boutique", "name_ar": "روز بوتيك",
  "sells": "Dresses and shoes", "sells_ar": "فساتين وأحذية",
  "look": "soft",
  "colors": { "main": "#c2185b", "background": "#fff7f9" },
  "logo": "photos/logo.png", "hero": "photos/1.jpg", "notice": "Closed on Sunday",
  "tagline": "New dresses every week", "about": "A small shop in Tyre.",
  "city": "Tyre", "address": "Main street", "map": "https://maps.app.goo.gl/…", "hours": "Every day 10:00 to 20:00",
  "instagram": "rose.boutique", "whatsapp": "03 123 456", "phone": "03 123 456", "facebook": "rose.boutique", "tiktok": "rose.boutique",
  "delivery": "All Lebanon in 2 days", "delivery_fee": 4, "free_delivery_from": 100, "payment": "Cash on delivery", "exchange": "Within 3 days", "currency": "USD",
  "products": [
    {
      "id": "red-dress", "name": "Red dress", "name_ar": "فستان أحمر", "type": "Dresses", "type_ar": "فساتين",
      "price": 45, "old_price": 60, "price_is_demo": true, "sold_out": false, "hidden": false, "sizes": ["S", "M", "L"], "colors": ["red", "black"],
      "text": "Long dress with a belt.", "photos": ["photos/1.jpg", "photos/2.jpg"], "post": "https://www.instagram.com/p/…"
    }
  ],
  "research": { "followers": 21000, "domain_idea": "roseboutique.com", "personal_line": "I loved the red dress", "missing": ["opening hours"] }
}
```

- `look` is `bold`, `soft` or `clean`.
- Every text can also have an Arabic version with `_ar` behind its name.
- `price_is_demo` shows “demo price” beside the price.
- `research` is only for the dashboard. It is never sent to visitors.
- Mistakes don't stop a shop. The dashboard lists them under **More**, for example a missing photo or a product without a price.

## The shop design

`Shop/` holds one design with three looks: `page.html`, `shop.js` and `shop.css` are shared, and each look adds its own CSS file. Every shop has search, filters, sorting, saved items, a bag, quick add, photo zoom, English and Arabic, and orders by WhatsApp or Instagram. There is no online payment. The fonts are free ([licences](Shop/fonts/OFL.txt)) and are served by the site itself.

## Dashboard

- **Demos**: add, edit and update shops, set a status, write notes, send a message, delete.
- **Real websites**: the clients. Each one shows its orders, own domain, sign-in, last backup, visits and the day of the next payment.
- **Old websites**: the older websites on the same server. Tick them and press Delete.
- **Settings**: the alarm on your phone, the texts of the messages, the password, the two-step sign-in, and the dates of the security certificates.

Opening WhatsApp or Instagram for a new shop changes its status to “Message sent”. **I didn't send it** puts that right. A shop that didn't answer after three days appears under **Write again**, with a second text that is ready to send. Nothing is sent by itself.

Each shop shows how often it was opened since the message was sent. One person counts once per half hour. Robots, link previews and the signed-in owner don't count. No visitor addresses are stored.

### Edit a shop

Works on a computer and on a phone. Nothing is public before you press **Save**, and then it is online at once.

- **Products**: name, price, old price, sizes, colours, text and photos. Add, copy, hide, mark as sold out, delete, and move them by hand. **Change prices** changes many at once.
- **Shop**: name and texts, contacts, address and hours, delivery, payment, and a line at the top of the website.
- **Design**: look, colours, logo and cover photo.
- **Orders**: a copy of every order that customers send by WhatsApp or Instagram. Orders are removed after a year.
- **Website**: link and visits, own domain, the client's sign-in, backups, pause, earlier versions, and a copy of everything. A demo has **Make it a real website** here.

Photos are made smaller in the browser before they are sent. The last 15 versions of a shop are kept, and one of each day before that for 30 days.

### When a shop buys its website

1. **Real websites → New real website**, then choose the demo, or start with an empty website. It moves to that page, nothing on it says demo any more, and Google may list it. Demo prices have to be confirmed or removed first. A real website is never replaced from GitHub.
2. **Sign-in for the client** makes a username and password. The client can change products, texts, design and orders of this shop and nothing else. **See what the client sees** shows their page without signing in as them.
3. **Own domain**: at the company where the domain was bought, point it to the server as the dashboard shows. Then press Connect. The server helper adds the host names to IIS and gets a free certificate. The old address sends visitors to the new one.

### Backups

Every real website is copied once a day to the folder `backups` on the server: products, texts, photos, orders and settings. Demos have no backup.

- A copy stays for 30 days. A photo that didn't change is kept only once.
- **Website → Backups → Bring back** puts an earlier copy online. New orders stay, and so does the version of now.
- A deleted real website stays under **Deleted** for 90 days and can be brought back with its orders, sign-in and domain.
- These copies are on the same server. **Download all** makes one file to keep somewhere else.

### The check that runs all day

The website looks at itself every minute: free space on the disk (at least 2 GB), the files and the backup of every real website, and the server helper. Every five minutes it also opens its own address and the domains of the clients like a visitor does, and looks at their certificates. What is wrong is shown in red at the top of the dashboard.

`/health` answers `200 OK`, or `503` when something is wrong. It gives no details to strangers. A free alarm service such as UptimeRobot can ask this address every five minutes and ring your phone. It also notices when the whole server is down.

### Two-step sign-in

Turn it on under **Settings → Two-step sign-in**. After the password, the dashboard then also asks for a code from an app on your phone: Passwords on an iPhone, Google Authenticator or Microsoft Authenticator. It is only for the owner. Clients sign in as before.

- **Don't ask on this device for 30 days** is for your own phone and computer. A new password, or a change to the two-step sign-in, makes every device ask once more.
- **Without your phone**, type one of the eight backup codes. Each one works once. Keep them somewhere else than on the phone.
- **New phone**: turn it off, then on again with the new phone.
- **No phone and no backup codes**: open the site folder on the server and run `dotnet Portfolio.dll --set-admin bilaladmin`. It asks for a new password and turns the two-step sign-in off. The same is needed when the website moves to a new server without `App_Data/keys`.

A code fits for about a minute, so the clock of the server must be right. The dashboard warns you when it isn't.

### The server helper

The website itself can't change IIS or touch other websites on the server. A small helper does that: the same program, started every minute by a scheduled task with `dotnet Portfolio.dll --server-helper helper.json`. It checks everything again itself:

- **Old websites**: it sends the list to the dashboard. For every chosen name it removes the IIS website, its app pool, its certificate binding and renewal, and its folder. That also works when somebody already deleted the folder by hand.
- **Own domains**: it checks that the domain points to this server and that no other website uses it. Then it adds the domain to IIS and asks simple-acme for a certificate.

`helper.json` is on the server and only administrators can change it:

| Setting | What it is |
| --- | --- |
| `exchange` | The folder shared with the website (`requests` and `status`) |
| `sites` | Only websites inside this folder can be deleted |
| `protect` | Names that are never deleted, also as a part of a longer name |
| `extras` | Other old folders that may be deleted |
| `site`, `address`, `email`, `wacs` | For own domains: the IIS website of the shops, the IP address of the server, the address for Let's Encrypt, and the path of simple-acme |

## Security

- The password is stored as a salted PBKDF2-SHA256 hash (600,000 iterations) in `App_Data/admin.json` on the server, never in Git. A new password signs out every other browser.
- Sign-in works only over HTTPS or from the server itself, with ten attempts per address in 15 minutes. After a thousand wrong passwords in a day, from all addresses together, an account only opens in browsers where somebody signed in to it before. The dashboard warns the owner of such an attack.
- With the two-step sign-in (RFC 6238), the password alone opens nothing. Every code works once. After thirty wrong codes in a day, from all addresses together, only a backup code works until the next day. The dashboard warns the owner when somebody typed the right password and then wrong codes.
- The key for the codes and the backup codes are encrypted in `App_Data/admin.json`, with the keys in `App_Data/keys`.
- Shops share the address with the dashboard. So their pages may only load their own files, and they can't call the dashboard or open it in a frame or window that they control.
- Every request to the dashboard is checked on the server. A client only reaches their own shop, and only the parts that are theirs. A change also needs a token that no other website can read.
- What visitors, clients and shop files contain is always shown as text and never runs. Links that are not normal web links are refused.
- Uploaded photos are checked by their content and get a new name. An order takes its prices from the shop, not from the browser.
- Only repositories of `bilalbaddah23` can be added, and only file types a website needs are unpacked.
- The server helper and simple-acme work with all rights on the server. So the install script lets only Windows and administrators change their folders and the folder of the website. It also installs the newest ASP.NET Core 10, which gets security fixes every month.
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

The test needs Node.js 22. It works in a temporary folder with a pretend GitHub, a pretend Windows server and a pretend DNS. `tests/dashboard.mjs` tests the dashboard, `tests/sign-in.mjs` the two-step sign-in, `tests/editing.mjs` everything about editing, clients and domains, `tests/real.mjs` the real websites, their backups and the check that runs all day, and `tests/attacks.mjs` what strangers, clients and bad files could try. `site.mjs` runs them all at the same time.

## Put it online

Every push to `main` runs `.github/workflows/release.yml`, which builds and tests the site and puts the ready-to-run files on the `release` branch. The install script on the server downloads that branch. It is kept outside this repository. It replaces the program and keeps `App_Data` (account, shop list, visits, orders), the shops and the backups.

## Files

| Path | What is in it |
| --- | --- |
| `Program.cs` | Start, addresses and security headers |
| `Server/` | Shops, GitHub import, editing, orders, visits, sign-in, backups, the check that runs all day, own domains and the server helper |
| `Shop/` | The shop design |
| `Content/`, `wwwroot/admin/` | Sign-in page, dashboard and editor |
