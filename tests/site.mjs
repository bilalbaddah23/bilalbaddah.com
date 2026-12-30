// The release test. Run after "dotnet publish -c Release -o out": node tests/site.mjs out
// Everything happens in one temporary folder: a copy of the site, a pretend GitHub and a pretend Windows server.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, utimesSync, writeFileSync } from 'node:fs';
import { cp, mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer, request } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { crc32, deflateSync } from 'node:zlib';
import { fakeServer } from './fake-server.mjs';

const source = resolve(process.argv[2] || 'out');
await Promise.all(['Portfolio.dll', 'web.config', 'Content/admin.html', 'Shop/shop.js', 'Shop/fonts/baloo.woff2'].map(name => readFile(join(source, name))));
const base = 'http://127.0.0.1:5286', temp = await mkdtemp(join(tmpdir(), 'webbloom-test-')), folder = join(temp, 'site');
const phone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Instagram 350.0';

// ---- A pretend GitHub that serves zip files ----
function zip(files) {
  const parts = [], list = [], comment = Buffer.from('c'.repeat(40));
  let at = 0;
  for (const [name, body] of Object.entries(files)) {
    const n = Buffer.from(name), data = Buffer.from(body), crc = crc32(data), head = Buffer.alloc(30), entry = Buffer.alloc(46);
    for (const [b, o] of [[head, 0], [entry, 2]]) {
      b.writeUInt16LE(20, 4 + o); b.writeUInt16LE(0x800, 6 + o); b.writeUInt32LE(crc, 14 + o);
      b.writeUInt32LE(data.length, 18 + o); b.writeUInt32LE(data.length, 22 + o); b.writeUInt16LE(n.length, 26 + o);
    }
    head.writeUInt32LE(0x04034b50); entry.writeUInt32LE(0x02014b50); entry.writeUInt16LE(20, 4); entry.writeUInt32LE(at, 42);
    parts.push(head, n, data); list.push(entry, n); at += 30 + n.length + data.length;
  }
  const names = Buffer.concat(list), end = Buffer.alloc(22), count = Object.keys(files).length;
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(count, 8); end.writeUInt16LE(count, 10);
  end.writeUInt32LE(names.length, 12); end.writeUInt32LE(at, 16); end.writeUInt16LE(comment.length, 20);
  return Buffer.concat([...parts, names, end, comment]);
}
function png(w, h) {
  const chunk = (type, data) => {
    const b = Buffer.concat([Buffer.from(type), data]), out = Buffer.alloc(b.length + 8);
    out.writeUInt32BE(data.length); b.copy(out, 4); out.writeUInt32BE(crc32(b), b.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w); head.writeUInt32BE(h, 4); head.set([8, 2], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(Buffer.alloc((w * 3 + 1) * h))), chunk('IEND', Buffer.alloc(0))]);
}
const photo = png(900, 1200), rose = {
  name: 'Rose & Thorn </script><script>alert(1)</script>', name_ar: 'روز', look: 'soft', colors: { main: '#c2185b' }, city: 'Tyre', sells: 'Dresses',
  instagram: 'https://www.instagram.com/rose.thorn/', whatsapp: '03 123 456',
  products: [
    { name: 'Red dress', price: 45, sizes: ['S', 'M'], type: 'Dresses', photos: ['1.png'], text: 'Long "red" <b>dress</b>' },
    { name: 'Blue dress', price: 30, price_is_demo: true, photos: ['photos/2.png'] },
    { name: 'No photo', price: 5, photos: ['gone.png'] },
  ],
  research: { followers: 98765, personal_line: 'SECRET LINE', domain_idea: 'rosethorn.com' },
};
const repos = {
  'webbloom-shops-01': {
    'r-HEAD/README.md': 'list', 'r-HEAD/rose/shop.json': JSON.stringify(rose), 'r-HEAD/rose/photos/1.png': photo, 'r-HEAD/rose/photos/2.png': photo,
    'r-HEAD/broken/shop.json': '{ "name": "Broken", ', 'r-HEAD/admin/shop.json': JSON.stringify(rose), 'r-HEAD/admin/photos/1.png': photo,
  },
  pages: {
    'r-HEAD/index.html': 'a list of shops', 'r-HEAD/old-style/index.html': '<!doctype html><title>Old Style</title><link rel="stylesheet" href="style.css"><script src="app.js"></script>',
    'r-HEAD/old-style/shop/index.html': '<title>All | Old Style</title>', 'r-HEAD/old-style/style.css': 'body{}', 'r-HEAD/old-style/app.js': '1',
    // None of these may be unpacked
    'r-HEAD/old-style/web.config': '<x/>', 'r-HEAD/old-style/run.exe': 'MZ', 'r-HEAD/old-style/.git/config': 'secret', 'r-HEAD/old-style/../../../escaped.txt': 'x',
    'r-HEAD/old-style/..\\..\\escaped.txt': 'x', 'r-HEAD/old-style/a/../../../../escaped.txt': 'x', 'r-HEAD/old-style/C:/escaped.txt': 'x',
  },
  empty: { 'r-HEAD/README.md': 'nothing here' },
};
const github = createServer((q, r) => {
  const files = repos[q.url.split('/')[2]];
  r.writeHead(files ? 200 : 404, { 'Content-Type': 'application/zip' });
  r.end(files && zip(files));
}).listen(5287, '127.0.0.1');

// ---- The pretend server with old websites ----
const old = fakeServer(join(temp, 'vps'), [
  { name: 'main', path: join(temp, 'vps', 'elsewhere'), host: 'bilalbaddah.com' }, { name: 'treasure', web: 'publish' }, { name: 'old-shop' },
  { name: 'BigBoutique', folder: 'boutique', web: 'publish', host: 'boutique.example.org' },
  { name: 'twin-a', folder: 'twins', web: 'a' }, { name: 'twin-b', folder: 'twins', web: 'b' }, { name: 'stubborn' }, { name: 'keep-me' }, { name: 'shares-pool', pool: 'keep-me' },
  { name: 'treasure-old' }, { name: 'second', host: 'new.treasure.com' }, { name: 'nottreasure' },
]);
const at = (...p) => join(old.base, ...p);

// ---- The site ----
const env = { ...process.env, ASPNETCORE_ENVIRONMENT: 'Production', DOTNET_NOLOGO: '1', Shops__Download: 'http://127.0.0.1:5287/{owner}/{repo}/zip/HEAD', Server__Path: old.exchange };
const children = [];
function run(args, input) {
  const child = spawn('dotnet', ['Portfolio.dll', ...args], { cwd: folder, windowsHide: true, env });
  children.push(child);
  child.log = '';
  child.stdout.on('data', b => child.log += b);
  child.stderr.on('data', b => child.log += b);
  if (input !== undefined) child.stdin.end(input + '\n');
  return child;
}
async function start() {
  const child = run(['--urls', base]);
  for (let i = 0; i < 200 && child.exitCode == null; i++) {
    try { await fetch(base + '/robots.txt'); return child; } catch { await new Promise(r => setTimeout(r, 50)); }
  }
  throw Error(child.log || 'Server did not start');
}
async function stop(child) { const closed = once(child, 'close'); child.kill(); await closed; }
async function helper() {
  const child = run(['--server-helper', old.settings]), [code] = await once(child, 'close');
  assert.equal(code, 0, child.log);
}

// Minimal browser: keeps cookies, never follows redirects.
class Browser {
  jar = new Map();
  async go(path, init = {}) {
    const r = await fetch(base + path, { ...init, redirect: 'manual', headers: { 'User-Agent': phone, ...init.headers, Cookie: [...this.jar].map(([k, v]) => `${k}=${v}`).join('; ') } });
    for (const c of r.headers.getSetCookie()) {
      const [pair] = c.split(';'), i = pair.indexOf('='), value = pair.slice(i + 1);
      if (value) this.jar.set(pair.slice(0, i), value); else this.jar.delete(pair.slice(0, i));
    }
    return r;
  }
  async login(username, password, next = '') {
    const csrf = (await (await this.go('/admin/login')).text()).match(/name="csrf" value="([^"]+)"/)?.[1];
    assert.ok(csrf, 'the sign-in form has a token');
    const r = await this.go('/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ csrf, username, password, next }) });
    if (r.status === 303) this.csrf = (await (await this.go('/admin/api/session')).json()).csrf;
    return r;
  }
  async post(path, body, headers = {}) {
    const r = await this.go('/admin/api' + path, { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json', 'X-CSRF-TOKEN': this.csrf, ...headers } });
    return { status: r.status, ...await r.json().catch(() => ({})) };
  }
  async get(path) { return (await this.go('/admin/api' + path)).json(); }
  async add(repo, more) {
    const first = await this.post('/import', { repo, ...more });
    if (first.status !== 200) return first;
    for (;;) { const job = await this.get('/import'); if (!job.running) return job; await new Promise(r => setTimeout(r, 50)); }
  }
}
const open = (path, headers = {}, init = {}) => fetch(base + path, { redirect: 'manual', ...init, headers: { 'User-Agent': phone, ...headers } });
// fetch() can't set Host or send odd paths, so this goes one level lower.
const raw = (path, headers = {}) => new Promise((ok, fail) => request({ host: '127.0.0.1', port: 5286, path, headers }, r => {
  let text = '';
  r.on('data', b => text += b).on('end', () => ok({ status: r.statusCode, headers: r.headers, text }));
}).on('error', fail).end());

try {
  await cp(source, folder, { recursive: true });
  mkdirSync(join(folder, '.well-known', 'acme-challenge'), { recursive: true });
  writeFileSync(join(folder, '.well-known', 'acme-challenge', 'token_12345'), 'proof');
  let server = await start();

  // Without an account nobody gets in
  assert.equal((await open('/')).headers.get('location'), '/admin');
  assert.equal((await open('/admin')).headers.get('location'), '/admin/login');
  const setup = await (await open('/admin/login')).text();
  assert.match(setup, /isn&#x27;t set up yet/);
  assert.doesNotMatch(setup, /<form|\{\{/);
  const [code] = await once(run(['--set-admin', 'bilaladmin'], 'Smoke-Test-Pass-1'), 'close');
  assert.equal(code, 0);

  // Everything except the shops is private
  for (const path of ['session', 'shops', 'import', 'old', 'certificate']) assert.equal((await open('/admin/api/' + path)).status, 401, path);
  for (const path of ['shops/rose', 'delete', 'message', 'import', 'old/delete', 'password'])
    assert.equal((await open('/admin/api/' + path, { 'Content-Type': 'application/json' }, { method: 'POST', body: '{}' })).status, 401, path);
  for (const path of ['/App_Data/admin.json', '/appsettings.json', '/web.config', '/Portfolio.dll', '/Content/admin.html', '/Shop/page.html', '/missing', '/rose/', '/shops/'])
    assert.equal((await open(path)).status, 404, path);
  for (const path of ['/robots.txt', '/favicon.ico', '/admin.css', '/admin.js', '/login.js', '/assets/bb.svg', '/assets/inter.woff2']) assert.equal((await open(path)).status, 200, path);
  assert.equal((await raw('/x', { Host: 'www.bilalbaddah.com' })).headers.location, 'http://bilalbaddah.com/x');
  assert.equal((await raw('/.well-known/acme-challenge/token_12345')).text, 'proof');
  assert.equal((await raw('/.well-known/acme-challenge/..%2f..%2fweb.config')).status, 404);

  // Sign-in
  const guest = new Browser();
  assert.equal((await guest.go('/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'username=bilaladmin&password=Smoke-Test-Pass-1' })).status, 400, 'no token, no sign-in');
  const wrong = await guest.login('bilal"><b>', 'wrong');
  assert.equal(wrong.status, 401);
  assert.doesNotMatch(await wrong.text(), /"><b>/);
  const admin = new Browser(), signedIn = await admin.login('BilalAdmin', 'Smoke-Test-Pass-1', '//evil.example');
  assert.equal(signedIn.status, 303);
  assert.equal(signedIn.headers.get('location'), '/admin', 'sign-in never sends anyone to another website');
  assert.match(signedIn.headers.getSetCookie().find(c => c.startsWith('bb_admin=')), /httponly/i);
  const dashboard = await admin.go('/admin');
  assert.equal(dashboard.status, 200);
  assert.equal(dashboard.headers.get('cache-control'), 'no-store');
  assert.match(dashboard.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  assert.equal(dashboard.headers.get('cross-origin-opener-policy'), 'same-origin');
  assert.equal((await admin.post('/message', { text: 'x' }, { 'X-CSRF-TOKEN': 'forged' })).status, 400);
  assert.equal((await admin.post('/message', { text: 'x' }, { Origin: 'https://evil.example' })).status, 403);

  // Adding shops
  for (const [repo, text] of [['', /Write the name/], ['a b', /Write the name/], ['someone-else/shop', /Only repositories of bilalbaddah23/]]) assert.match((await admin.add(repo)).error, text);
  assert.match((await admin.add('not-there')).error, /no public repository called not-there/);
  assert.match((await admin.add('empty')).error, /No shops found/);
  const first = await admin.add('https://github.com/bilalbaddah23/webbloom-shops-01');
  assert.deepEqual(first.added, ['rose']);
  assert.equal(first.problems.length, 2, first.problems.join());
  assert.deepEqual((await admin.add('pages')).added, ['old-style']);
  assert.deepEqual(readdirSync(temp, { recursive: true }).map(String).filter(f => /escaped|web\.config$|run\.exe|\.git/.test(f)), [join('site', 'web.config')], 'only safe files are unpacked');
  const listed = (await admin.get('/shops')).shops, of = slug => listed.find(s => s.slug === slug);
  assert.equal(of('rose').name, rose.name);
  assert.equal(of('rose').products, 2);
  assert.equal(of('rose').whatsApp, '9613123456');
  assert.equal(of('rose').instagram, 'rose.thorn');
  assert.equal(of('rose').personal, 'SECRET LINE');
  assert.equal(of('old-style').name, 'Old Style');

  // The public shop
  assert.equal((await open('/rose')).headers.get('location'), '/rose/');
  assert.equal((await open('/Rose/shop?type=A')).headers.get('location'), '/rose/shop?type=A');
  const page = await open('/rose/'), html = await page.text();
  assert.equal(page.status, 200);
  assert.equal(page.headers.get('x-robots-tag'), 'noindex');
  assert.equal(page.headers.get('cross-origin-opener-policy'), null);
  assert.match(page.headers.get('content-security-policy'), /default-src 'none'; script-src 'self'/);
  assert.doesNotMatch(html, /<script>alert|SECRET LINE|rosethorn\.com|98765|\{\{/);
  assert.match(html, /<title>Rose &amp; Thorn &lt;\/script&gt;/);
  const data = JSON.parse(html.match(/id="data">([\s\S]*?)<\/script>/)[1]);
  assert.equal(data.name, rose.name);
  assert.deepEqual(data.products.map(p => [p.id, p.price, p.demo ?? false, p.photos[0].w]), [['red-dress', 45, false, 900], ['blue-dress', 30, true, 900]]);
  const product = await (await open('/rose/p/red-dress')).text();
  assert.match(product, /property="og:title" content="Red dress \| Rose/);
  assert.match(product, /property="og:image" content="http:\/\/127\.0\.0\.1:5286\/rose\/photos\/1\.png"/);
  assert.match(product, /content="Long &quot;red&quot; &lt;b&gt;dress&lt;\/b&gt;"/);
  for (const [path, status] of [['shop', 200], ['saved', 200], ['p/nothing', 404], ['shop.json', 404], ['photos/../shop.json', 404], ['photos/gone.png', 404], ['_/page.html', 404],
    ['_/../page.html', 404], ['_/fonts/OFL.txt', 404], ['_/icon.svg', 200], ['_/fonts/baloo.woff2', 200], ['_/soft.css', 200]]) {
    const r = await raw('/rose/' + path, { 'User-Agent': 'x' });
    assert.equal(r.status, status, path);
    assert.doesNotMatch(r.text, /SECRET LINE/, path);
  }
  const script = html.match(/<script src="([^"]+)" defer/)[1], js = await open(script, { 'Accept-Encoding': 'br' });
  assert.equal(js.headers.get('content-encoding'), 'br');
  assert.match(js.headers.get('cache-control'), /immutable/);
  assert.equal((await open(script, { 'If-None-Match': js.headers.get('etag') })).status, 304);
  const image = await open('/rose/photos/1.png?v=1');
  assert.equal(image.headers.get('content-type'), 'image/png');
  assert.match(image.headers.get('cache-control'), /immutable/);
  assert.equal((await image.arrayBuffer()).byteLength, photo.length);
  assert.equal((await open('/rose/', {}, { method: 'POST' })).status, 405);
  assert.equal((await open('/rose/', {}, { method: 'HEAD' })).status, 200);

  // Shops made of ready-made pages can't reach the dashboard or other files
  const ready = await open('/old-style/');
  assert.match(ready.headers.get('content-security-policy'), /connect-src http:\/\/127\.0\.0\.1:5286\/old-style\/;/);
  assert.equal((await open('/old-style/shop')).headers.get('location'), '/old-style/shop/');
  assert.equal((await open('/old-style/shop/')).status, 200);
  for (const path of ['web.config', 'run.exe', '..%2f..%2fApp_Data%2fadmin.json', '%2e%2e/%2e%2e/App_Data/admin.json', '..%5c..%5cApp_Data%5cadmin.json', '.git/config'])
    assert.notEqual((await raw('/old-style/' + path)).status, 200, path);

  // Visits: people count once per half hour; robots, link previews and the owner don't
  const visits = async () => (await admin.get('/shops')).shops.find(s => s.slug === 'rose').visits;
  assert.equal(await visits(), 1, 'one phone, several pages');
  await open('/rose/', { 'User-Agent': phone + ' other' });
  for (const agent of ['WhatsApp/2.23.20.0 (a long enough name)', 'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)', 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)'])
    await open('/rose/', { 'User-Agent': agent });
  await admin.go('/rose/', { headers: { 'User-Agent': phone + ' mine' } });
  assert.equal(await visits(), 2);

  // Status, notes and messages stay after a restart and after an update from GitHub
  assert.equal((await admin.post('/shops/rose', { status: 'dancing' })).status, 400);
  assert.equal((await admin.post('/shops/nobody', { status: 'sent' })).status, 404);
  assert.equal((await admin.post('/shops/rose', { status: 'sent', notes: ' call her ', message: 'Hi' })).status, 200);
  assert.equal((await admin.post('/message', { text: 'Hello {name}' })).status, 200);
  await stop(server);
  server = await start();
  repos['webbloom-shops-01']['r-HEAD/rose/shop.json'] = JSON.stringify({ ...rose, name: 'Rose', look: 'bold' });
  assert.deepEqual((await admin.add('webbloom-shops-01')).updated, ['rose']);
  const kept = await admin.get('/shops'), again = kept.shops.find(s => s.slug === 'rose');
  assert.deepEqual([kept.message, again.name, again.status, again.notes, again.message, !!again.sent, again.visits], ['Hello {name}', 'Rose', 'sent', 'call her', 'Hi', true, 2]);
  assert.notEqual(again.version, of('rose').version);
  assert.match(await (await open('/rose/')).text(), /data-look="bold"/);
  assert.equal(readdirSync(join(temp, 'shops')).filter(f => f.startsWith('rose.')).length, 1, 'the older version is removed');

  // Deleting a shop, and adding it again on purpose
  assert.equal((await admin.post('/delete', { slugs: [] })).status, 400);
  assert.equal((await admin.post('/delete', { slugs: ['rose', 'nobody'] })).count, 1);
  assert.equal((await open('/rose/')).status, 404);
  assert.deepEqual(readdirSync(join(temp, 'shops')).map(f => f.split('.')[0]), ['old-style']);
  const skipped = await admin.add('webbloom-shops-01');
  assert.deepEqual([skipped.added, skipped.deleted], [[], ['rose']]);
  assert.deepEqual((await admin.add('webbloom-shops-01', { restore: true })).added, ['rose']);
  assert.equal((await admin.get('/shops')).shops.find(s => s.slug === 'rose').status, 'new');

  // Old websites: the list
  assert.equal((await admin.get('/old')).ready, false);
  assert.match((await admin.post('/old/delete', { slugs: ['old-shop'] })).error, /isn't installed yet/);
  mkdirSync(at('loose-folder'));
  writeFileSync(at('old-shop', 'site', 'locked.txt'), 'x');
  chmodSync(at('old-shop', 'site', 'locked.txt'), 0o444);
  old.link(at('old-shop', 'link'), at('keep-me'));
  await helper();
  let state = await admin.get('/old');
  assert.deepEqual(Object.fromEntries(state.sites.map(s => [s.name, s.keep ?? ''])), {
    BigBoutique: '', treasure: 'Protected', 'treasure-old': 'Protected', second: 'Protected', 'old-shop': '', 'keep-me': '', nottreasure: '', 'shares-pool': '', stubborn: '', 'twin-a': '', 'twin-b': '',
  });
  assert.deepEqual(state.extras.map(e => e.name).sort(), [old.backups, at('loose-folder')].sort());

  // Old websites: names that aren't on the list never reach the helper
  for (const name of ['treasure', 'main', 'nothing', '../keep-me', at('keep-me')]) assert.match((await admin.post('/old/delete', { slugs: [name] })).error, /can't be deleted/, name);
  assert.deepEqual(readdirSync(join(old.exchange, 'requests')), []);

  // Old websites: deleting. The second request is made by hand, as if the website was broken into: the helper has
  // to refuse those names itself. Every path in it is a pretend one inside the temporary folder.
  assert.equal((await admin.post('/old/delete', { slugs: ['old-shop', 'BigBoutique', 'twin-a', 'stubborn', 'shares-pool', old.backups, at('loose-folder')] })).waiting, true);
  const refused = ['treasure', 'treasure-old', 'second', 'main', '../keep-me', at('keep-me'), at('treasure'), at('treasure', 'publish')];
  writeFileSync(join(old.exchange, 'requests', 'forged.json'), JSON.stringify({ names: refused }));
  writeFileSync(join(old.exchange, 'requests', 'garbage.json'), 'not json');
  await helper();
  state = await admin.get('/old');
  const result = name => state.results.find(r => r.name === name);
  for (const name of ['old-shop', 'BigBoutique', 'shares-pool', old.backups, at('loose-folder')]) assert.equal(result(name).ok, true, `${name}: ${result(name).text}`);
  for (const name of [...refused, 'stubborn', 'twin-a']) assert.equal(result(name).ok, false, name);
  assert.match(result('twin-a').text, /another website uses the same folder/);
  assert.match(result('stubborn').text, /IIS did not delete/);
  assert.deepEqual(readdirSync(old.base).sort(), ['keep-me', 'nottreasure', 'second', 'stubborn', 'treasure', 'treasure-old', 'twins']);
  for (const path of [at('treasure', 'publish', 'index.html'), at('keep-me', 'site', 'photos', '1.jpg'), at('twins', 'b', 'index.html'), join(temp, 'vps', 'elsewhere', 'index.html')]) assert.ok(existsSync(path), path);
  assert.ok(!existsSync(old.backups));
  const left = ['keep-me', 'main', 'nottreasure', 'second', 'stubborn', 'treasure', 'treasure-old', 'twin-b'];
  assert.deepEqual(readdirSync(old.renewals).sort(), left.map(n => n + '.renewal.json').sort());
  assert.deepEqual([...old.read(old.config).matchAll(/site name="([^"]+)"/g)].map(m => m[1]).sort(), left);
  const calls = old.commands();
  assert.match(calls, /netsh http delete sslcert hostnameport=boutique\.example\.org:443/);
  assert.match(calls, /appcmd delete apppool BigBoutique/);
  assert.doesNotMatch(calls, /treasure|bilalbaddah|apppool keep-me|name:keep-me|delete site (main|keep-me)/);
  assert.equal(state.waiting, false);

  // A helper that stopped is noticed
  assert.equal(state.asleep, false);
  utimesSync(join(old.exchange, 'status', 'state.json'), new Date(), new Date(Date.now() - 6 * 60e3));
  assert.equal((await admin.get('/old')).asleep, true);
  await helper();
  assert.equal((await admin.get('/old')).asleep, false);

  // A new password signs out every other browser
  const other = new Browser();
  assert.equal((await other.login('bilaladmin', 'Smoke-Test-Pass-1')).status, 303);
  assert.equal((await admin.post('/password', { current: 'nope', next: 'Another-Pass-22' })).status, 400);
  assert.equal((await admin.post('/password', { current: 'Smoke-Test-Pass-1', next: 'short' })).status, 400);
  assert.equal((await admin.post('/password', { current: 'Smoke-Test-Pass-1', next: 'Another-Pass-22' })).status, 200);
  assert.equal((await other.go('/admin/api/session')).status, 401);
  admin.csrf = (await admin.get('/session')).csrf;
  assert.equal((await admin.go('/admin/logout', { method: 'POST', headers: { 'X-CSRF-TOKEN': admin.csrf } })).status, 302);
  assert.equal((await admin.go('/admin/api/session')).status, 401);
  assert.equal((await admin.login('bilaladmin', 'Another-Pass-22')).status, 303);

  // Five sign-in attempts in fifteen minutes
  let blocked;
  for (let i = 0; i < 4; i++) { blocked = await new Browser().login('bilaladmin', 'guess'); if (blocked.status !== 401) break; }
  assert.equal(blocked.status, 429);
  assert.match(await blocked.text(), /Too many sign-in attempts/);
  assert.doesNotMatch(server.log, /fail:|crit:|Unhandled/, server.log);
  assert.ok(readFileSync(join(folder, 'App_Data', 'shops.json'), 'utf8').includes('old-style'));
  console.log('OK: private dashboard, sign-in, adding, updating and deleting shops, public pages, visits, messages, old websites, password and attempt limit.');
} finally {
  github.close();
  for (const child of children) if (child.exitCode === null && child.signalCode === null) await stop(child);
  await rm(temp, { recursive: true, force: true, maxRetries: 4, retryDelay: 300 });
}
