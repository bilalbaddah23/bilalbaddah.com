// Run after "dotnet publish -c Release -o out": node tests/attacks.mjs out
// What strangers, clients and bad files could try against the website. Every attack here has to fail.
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { onStage, png } from './harness.mjs';

const photo = png(600, 800), code = '"><img src=x onerror=alert(1)></script><b>', json = { 'Content-Type': 'application/json' };
const shop = name => ({ name, whatsapp: '03 123 456', products: [{ name: 'Red dress', price: 45, photos: ['1.png'] }], research: { personal_line: 'SECRET LINE' } });
const repos = {
  'webbloom-shops-01': Object.fromEntries(['rose', 'lily', 'mint'].flatMap(s => [[`r-HEAD/${s}/shop.json`, JSON.stringify(shop(s))], [`r-HEAD/${s}/1.png`, photo]])),
  // A text that was cut in the middle of an emoji
  half: { 'r-HEAD/half/shop.json': JSON.stringify({ ...shop('half \ud83d'), about: 'C:\\new \ud83d', research: { personal_line: 'Nice \ud83d photos' } }), 'r-HEAD/half/1.png': photo, 'r-HEAD/README.md': 'x' },
  // A file that is far too big when it is unpacked
  big: { 'r-HEAD/big/index.html': '<title>Big</title>', 'r-HEAD/big/a.png': Buffer.alloc(61e6), 'r-HEAD/README.md': 'x' },
  // On Windows the two photos are one file. That may not stop the whole import.
  pages: { 'r-HEAD/other/index.html': '<title>Other</title>', 'r-HEAD/old-style/index.html': '<title>Old Style</title>', 'r-HEAD/old-style/Photo.png': photo, 'r-HEAD/old-style/photo.png': photo, 'r-HEAD/old-style/nul.png': photo, 'r-HEAD/old-style/con/a.png': photo },
};
const sites = [{ name: 'old-shop' }, { name: 'treasure' }];

// The daily check and its backup stay out of this test: real.mjs tests them.
await onStage(5370, { repos, sites, settings: { Health__Every: '3600' } }, async ({ temp, old, run, start, stop, helper, send, Browser }) => {
  await once(run(['--set-admin', 'bilaladmin'], 'Smoke-Test-Pass-1'), 'close');
  await helper();
  let server = await start({ SignIn__Strangers: '40' });
  const owner = new Browser(), ann = new Browser(), bob = new Browser(), text = async (path, more) => { const r = await send(path, more); return { status: r.status, headers: r.headers, text: await r.text() }; };
  await owner.login('bilaladmin', 'Smoke-Test-Pass-1');
  assert.equal((await owner.add('webbloom-shops-01')).added.length, 3);
  assert.deepEqual((await owner.add('pages')).problems, []);
  assert.deepEqual((await owner.add('half')).added, ['half']);
  const half = await owner.get('/site/half');
  assert.deepEqual([half.shop.name, half.shop.about], ['half', 'C:\\new']);
  assert.equal((await owner.post('/site/half/save', { rev: half.rev, shop: { ...half.shop, tagline: 'Sweets \ud83c' } })).shop?.tagline, 'Sweets');
  const people = {};
  for (const [who, slug, username] of [[ann, 'rose', 'ann'], [bob, 'lily', 'bob']]) {
    assert.equal((await owner.post(`/manage/${slug}`, { real: true, prices: 'right' })).status, 200);
    const { password } = people[username] = await owner.post(`/manage/${slug}/login`, { username });
    assert.equal((await who.login(username, password)).status, 303);
  }
  assert.deepEqual((await owner.add('big')).problems, ['big: The files of this shop are too big.']);
  assert.ok(!readdirSync(join(temp, 'shops')).some(f => /^big\.|\.zip$/.test(f)), 'and nothing of it stays on the disk');
  const folderOf = slug => join(temp, 'shops', readdirSync(join(temp, 'shops')).find(f => f.startsWith(slug + '.')));
  assert.deepEqual(readdirSync(folderOf('old-style')).sort(), ['Photo.png', 'index.html'], 'the same name twice and the names of Windows devices are left out');

  // ---- Every address of the dashboard, read from the code, so a new one is never forgotten ----
  const place = { app: '', signedIn: '/admin/api', api: '/admin/api', site: '/admin/api/site/{slug}', one: '/admin/api/manage/{slug}' };
  const routes = ['Program.cs', 'Server/Api.cs', 'Server/EditorApi.cs'].flatMap(f => [...readFileSync(join(import.meta.dirname, '..', f), 'utf8').matchAll(/(\w+)\.Map(Get|Post)\("([^"]*)"/g)])
    .map(([, group, method, path]) => ({ group, method: method.toUpperCase(), path: (place[group] + path).replace('{slug}', 'lily').replace(/\{\w+\}/g, 'x') })).filter(r => r.path.startsWith('/admin/api'));
  assert.ok(routes.length > 32, `only ${routes.length} addresses`);
  for (const { group, method, path } of routes) {
    const body = method === 'POST' ? '{}' : undefined;
    assert.equal((await send(path, { method, headers: json, body })).status, 401, `a stranger: ${method} ${path}`);
    if (group !== 'signedIn' || path.endsWith('two-step')) assert.equal((await ann.go(path, { method, headers: { ...json, 'X-CSRF-TOKEN': ann.csrf }, body })).status, 403, `the client of another website: ${method} ${path}`);
  }
  // Other ways to write the same address, and headers that some servers believe
  for (const path of ['/ADMIN/API/SHOPS', '/admin/api/shops/', '/admin//api/shops', '/admin/./api/shops', '/admin/x/../api/shops', '/rose/../admin/api/shops', '/%61dmin/%61pi/shops', '/admin%2fapi%2fshops', '/admin/api/shops%00', '/admin/api/shops;x', '/admin/api/shops.json', '/admin/login/../api/shops', '/admin/api/shops%20', '//admin/api/shops', '/rose/..%2fadmin/api/shops'])
    for (const who of [send, (p, m) => ann.go(p, m)]) { const r = await who(path); assert.ok([302, 400, 401, 403, 404].includes(r.status) && !(await r.text()).includes('"slug"'), `${r.status} ${path}`); }
  for (const headers of [{ 'X-Original-URL': '/admin/api/shops' }, { 'X-Rewrite-URL': '/admin/api/shops' }, { 'X-Forwarded-For': '127.0.0.1', 'X-Real-IP': '127.0.0.1' }, { 'X-HTTP-Method-Override': 'GET' }, { Authorization: 'Basic YmlsYWxhZG1pbjpTbW9rZS1UZXN0LVBhc3MtMQ==' }, { Cookie: 'bb_admin=true; role=owner; admin=1' }, { Host: 'localhost' }])
    assert.equal((await send('/admin/api/shops', { headers })).status, 401, JSON.stringify(headers));

  // ---- Files that are nobody's business ----
  const secret = /"(hash|salt|stamp|personal_line|connectionstrings)"|SECRET LINE|PRIVATE KEY|<configuration/i;
  for (const from of ['/', '/rose/', '/rose/_/', '/old-style/', '/admin/', '/.well-known/acme-challenge/'])
    for (const file of ['App_Data/admin.json', '../App_Data/admin.json', '..%2f..%2fApp_Data%2fadmin.json', '..%5c..%5cApp_Data%5cadmin.json', '%2e%2e/%2e%2e/App_Data/admin.json', '%252e%252e%252fApp_Data%252fadmin.json', '....//App_Data/admin.json', '..;/App_Data/admin.json',
      'shop.json', 'SHOP.JSON', 'shop.json%20', 'shop.json.', 'shop.json::$DATA', 'shop.json%00.png', 'shop.json%0a', '1.png/../shop.json', 'photos/..%2fshop.json', 'web.config', 'appsettings.json', 'Portfolio.dll', '.git/config', 'page.html', '../Shop/page.html', '/etc/passwd', '..%2f..%2f..%2f..%2f..%2fetc%2fpasswd', 'C:%5cWindows%5cwin.ini']) {
      const r = await text(from + file);
      assert.ok(r.status < 500 && !secret.test(r.text) && !/^root:|\[fonts\]/m.test(r.text), `${r.status} ${from}${file}`);
    }
  assert.equal((await ann.go('/admin/api/site/rose/versions/..%2f..%2fshop')).status, 404);

  // ---- Signing in without the password ----
  const guess = (from, username, password = 'x', next = '', host) => new Browser(host, from).login(username, password, next);
  const tricks = ["' OR '1'='1", "bilaladmin'--", '" or ""="', '{"$ne":null}', '*)(uid=*))(|(uid=*', '%00', '\u0000', 'bilaladmin\u0000', code, 'x'.repeat(500), '😀'.repeat(60)];
  for (const [i, trick] of tricks.entries())
    for (const [username, password] of [[trick, trick], ['bilaladmin', trick]]) {
      const r = await guess(`127.0.1.${i}`, username, password), page = await r.text();
      assert.ok(r.status === (trick.includes('\0') ? 400 : 401) && !page.includes(code), `${r.status} ${JSON.stringify(trick).slice(0, 40)}`);
    }
  const form = new Browser(undefined, '127.0.2.1'), csrf = (await (await form.go('/admin/login')).text()).match(/name="csrf" value="([^"]+)"/)[1];
  const post = (body, headers) => form.go('/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...headers }, body });
  const right = { username: 'bilaladmin', password: 'Smoke-Test-Pass-1' };
  assert.equal((await post(new URLSearchParams(right))).status, 400, 'without the token of the form');
  assert.equal((await post(new URLSearchParams({ ...right, csrf: owner.csrf }))).status, 400, 'with the token of somebody else');
  for (const body of [`csrf=${csrf}&username=x&username=bilaladmin&password=x`, `csrf=${csrf}&username[]=bilaladmin&password[]=x`, `csrf=${csrf}`]) assert.equal((await post(body)).status, 401, body.slice(-40));
  assert.equal((await post(new URLSearchParams({ ...right, csrf, more: 'x'.repeat(30_000) }))).status, 413, 'a form that is much too big');
  assert.equal((await post(JSON.stringify(right), json)).status, 400);
  assert.ok(!form.jar.has('bb_admin'));

  // After the sign-in nobody is sent to another website
  for (const next of ['https://evil.example', '//evil.example', '/\\evil.example', '\\\\evil.example', '/\t/evil.example', '/\n/evil.example', 'javascript:alert(1)', ' //evil.example', '/admin\r\nSet-Cookie: x=1', '/%2f/evil.example', '/admin/../../evil.example', 'admin']) {
    const r = await new Browser().login('ann', people.ann.password, next), to = r.headers.get('location');
    assert.ok(r.status === 303 && new URL(to, 'https://bilalbaddah.com').origin === 'https://bilalbaddah.com' && !r.headers.get('set-cookie').includes('x=1'), `${next} -> ${to}`);
  }
  for (const [path, host] of [['/', 'evil.example'], ['/x', 'www.evil.example'], ['/rose', 'evil.example'], ['/admin', 'evil.example'], ['/rose//evil.example/', '127.0.0.1'], ['//evil.example/', '127.0.0.1'], ['/old-style/%2f%2fevil.example', '127.0.0.1']]) {
    const to = (await send(path, { headers: { Host: host } })).headers.get('location');
    assert.ok(!to || new URL(to, 'https://bilalbaddah.com').host === 'bilalbaddah.com', `${host}${path} -> ${to}`);
  }

  // ---- Another website uses the browser of the owner ----
  const change = (headers, body = '{"text":"hacked"}') => owner.go('/admin/api/message', { method: 'POST', headers: { ...json, ...headers }, body });
  for (const [headers, status] of [[{}, 400], [{ 'X-CSRF-TOKEN': 'x' }, 400], [{ 'X-CSRF-TOKEN': ann.csrf }, 400], [{ 'X-CSRF-TOKEN': owner.csrf, Origin: 'https://evil.example' }, 403], [{ 'X-CSRF-TOKEN': owner.csrf, Origin: 'null' }, 403], [{ 'X-CSRF-TOKEN': owner.csrf, 'Content-Type': 'text/plain' }, 404]])
    assert.equal((await change(headers)).status, status, JSON.stringify(headers).slice(0, 60));
  assert.equal((await owner.go('/admin/logout', { method: 'POST' })).status, 400);
  assert.equal((await owner.get('/shops')).message, null, 'nothing was changed');
  for (const path of ['/admin', '/admin/login', '/admin/edit/rose', '/missing']) {
    const r = await owner.go(path), rules = r.headers.get('content-security-policy');
    assert.match(rules, /default-src 'none'; script-src http:\/\/127\.0\.0\.1:5370\/admin\/; .*frame-ancestors 'none'/, path);
    assert.equal(r.headers.get('cross-origin-opener-policy'), 'same-origin-allow-popups');
    assert.ok([...r.headers.keys()].every(name => name !== 'access-control-allow-origin'), path);
  }
  // Ready-made pages have scripts that we didn't write. These rules keep them away from the dashboard.
  const pages = (await send('/old-style/')).headers;
  assert.match(pages.get('content-security-policy'), /script-src http:\/\/127\.0\.0\.1:5370\/old-style\/ .*connect-src http:\/\/127\.0\.0\.1:5370\/old-style\/; frame-src 'none'; object-src 'none'; worker-src 'none'/);
  assert.equal(pages.get('cross-origin-opener-policy'), 'same-origin');
  assert.match((await send('/rose/')).headers.get('content-security-policy'), /default-src 'none'; script-src http:\/\/127\.0\.0\.1:5370\/rose\/_\/;/);

  // ---- Code in the texts of a shop ----
  const mine = await ann.get('/site/rose'), words = ['name', 'name_ar', 'sells', 'tagline', 'about', 'notice', 'city', 'address', 'hours', 'phone', 'delivery', 'payment', 'exchange'];
  const write = (change, product = {}) => ann.post('/site/rose/save', { rev: mine.rev, shop: { ...mine.shop, ...change, products: [{ ...mine.shop.products[0], ...product }, ...(change.products ?? [])] } });
  for (const [field, values] of Object.entries({
    map: ['javascript:alert(1)', 'data:text/html,<script>alert(1)</script>', 'http://maps.google.com/', 'https://a:b@evil.example/', '//evil.example'], facebook: ['javascript:alert(1)', 'https://evil.example/facebook.com', 'https://facebook.com.evil.example/x', 'https://facebook.com@evil.example/'],
    instagram: ['x"onclick="alert(1)', 'javascript:alert(1)', 'https://evil.example/rose', '../../admin'], tiktok: [code, 'https://evil.example/@rose'], whatsapp: ['javascript:alert(1)', code, '+961 3'],
  })) for (const value of values) { const r = await write({ [field]: value }); assert.deepEqual([r.status, r.field], [400, field], value); }
  for (const post of ['javascript:alert(1)', 'https://evil.example/', 'https://www.instagram.com.evil.example/p/1', 'https://www.instagram.com@evil.example/']) assert.equal((await write({}, { post })).field, 'post', post);
  const kept = await write({ ...Object.fromEntries(words.map(k => [k, code])), look: code, currency: code, colors: { main: 'red;}body{display:none', background: code }, products: [{ name: 'Two', price: 5, photos: ['../../../App_Data/admin.json', '/etc/passwd', 'shop.json', 'https://evil.example/x.png'] }] },
    { name: code, type: code, text: code, sizes: [code.slice(0, 24)], colors: [code.slice(0, 30)], id: '../../admin' });
  assert.equal(kept.status, 200, kept.error);
  assert.deepEqual([kept.shop.colors, kept.shop.look, kept.shop.currency, kept.shop.products[0].id, kept.shop.products[1].photos], [undefined, 'clean', 'USD', 'admin', []]);
  for (const path of ['/rose/', '/rose/shop', '/rose/p/admin', '/rose/_/icon.svg', '/rose/?edit', `/rose/${encodeURIComponent(code)}`]) {
    const page = (await (await ann.go(path)).text()).replaceAll(/<script (src|type|defer)[^>]*>/g, '');
    assert.doesNotMatch(page, /<img|<script|<b>|">(&lt;|\\u003c)img|\{\{/i, path);
  }

  // ---- Files that are not photos ----
  const upload = (body, who = ann) => who.post('/site/rose/photo', body), wide = png(1, 1);
  wide.writeUInt32BE(60_000, 16);
  for (const [what, body] of [['a page', Buffer.from('<html><script>alert(1)</script>' + ' '.repeat(200))], ['a drawing with a script', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>' + ' '.repeat(200))], ['a program', Buffer.from('MZ' + 'x'.repeat(200))], ['nothing', Buffer.alloc(0)], ['a photo with a false size', Buffer.concat([wide, Buffer.alloc(200)])], ['only the start of a photo', photo.subarray(0, 20)]])
    assert.equal((await upload(body)).status, 400, what);
  assert.equal((await upload(Buffer.concat([photo, Buffer.alloc(14e6)]))).status, 413);
  // Many photos at the same time, half of them broken: the photo of one may not disturb another.
  const broken = Buffer.from(photo.map((b, i) => i > 15 && i < 24 ? 255 : b)), many = await Promise.all(Array.from({ length: 80 }, (_, i) => upload(i % 2 ? broken : photo)));
  assert.deepEqual([...new Set(many.map((r, i) => `${i % 2 ? 'broken' : 'good'} ${r.status}`))].sort(), ['broken 400', 'good 200']);
  const mixed = await upload(Buffer.concat([photo, Buffer.from('<script>alert(1)</script><?php system($_GET[0]); ?>')]));
  assert.match(mixed.src, /^photos\/up-[\w-]+\.png$/, 'the server chooses the name');
  const shown = await send('/rose/' + mixed.src);
  assert.deepEqual([shown.headers.get('content-type'), shown.headers.get('x-content-type-options')], ['image/png', 'nosniff']);

  // ---- Orders ----
  const order = (body, more) => send('/lily/order', { method: 'POST', headers: json, body: typeof body === 'string' || body instanceof Buffer ? body : JSON.stringify({ code: 'AB12', items: [{ id: 'red-dress', n: 1 }], ...body }), ...more });
  assert.equal((await order({ total: 0.01, currency: 'LBP', name: code, note: 'Fast please \ud83d', phone: '03"onclick="alert(1)', done: true, test: false, items: [{ id: 'red-dress', n: -5, price: 0.01, name: 'Free' }, { id: 'red-dress', n: 1e9 }, { id: 'red-dress', n: '3' }, { id: 'red-dress', n: 1.5 }, { id: 'admin', n: 1 }] })).status, 204);
  const [sent] = await bob.get('/site/lily/orders');
  assert.deepEqual([sent.note, sent.total, sent.currency, sent.done, sent.lines.map(l => [l.name, l.count, l.price])], ['Fast please', 45 * 102, 'USD', false, [['Red dress', 1, 45], ['Red dress', 99, 45], ['Red dress', 1, 45], ['Red dress', 1, 45]]], 'the price comes from the shop');
  for (const [body, more] of [['['.repeat(20_000)], ['{"code":"AB12","items":[{"id":"red-dress","n":1}]}', { headers: { ...json, Origin: 'https://evil.example' } }], [{ code: 'A\nB1' }], [{ code: { $gt: '' } }], [{ items: { length: 1e9 } }], ['null'], ['{"code":"AB12","code":"AB12","items":[]}'], ['{"code":"AB12","items":[{"id":"\\ud800","n":1}]}'], [Buffer.from([...Buffer.from('{"code":"AB12","items":[{"id":"'), 255, ...Buffer.from('"}]}')])], [{ note: 'x'.repeat(31_000) }]]) assert.equal((await order(body, { from: '127.0.3.1', ...more })).status, 400, JSON.stringify(body).slice(0, 50));
  assert.equal((await send('/lily/order', { method: 'POST', headers: { ...json, 'Transfer-Encoding': 'chunked' } })).status, 400, 'an order without a length');

  // ---- Nonsense for every change: it is refused, and never a crash ----
  const state = async () => [await owner.get('/shops'), (await owner.get('/site/mint')).shop, { ...await owner.get('/session'), csrf: 0, time: 0 }], calm = await state();
  for (const { path } of routes.filter(r => r.method === 'POST'))
    for (const body of ['', 'null', '[]', '"x"', '{', '['.repeat(500), '{"slugs":{"a":1},"rev":"x","shop":[],"names":7,"code":[],"password":{"$ne":""},"current":{"$ne":""}}', '\u0000\u0001', '{"rev":0,"rev":0,"shop":{"name":"a","name":"b"}}', '{"rev":null,"shop":{"name":"\\ud800","products":[{"name":"\\ud800"},1,null]},"names":["\\ud800"],"text":"\\ud800","code":"\\ud800","domain":"\\ud800","username":"\\ud800"}', '{"rev":1e999,"shop":{"name":"x","products":[{"name":"x","price":1e999}]}}', Buffer.from([...Buffer.from('{"rev":null,"names":["'), 255, ...Buffer.from('"],"code":"'), 255, ...Buffer.from('","shop":{"name":"'), 255, ...Buffer.from('"}}')])]) {
      const r = await owner.go(path.replace('/lily', '/mint'), { method: 'POST', headers: { ...json, 'X-CSRF-TOKEN': owner.csrf }, body }), answer = await r.text();
      assert.ok(r.status < 500 && !/Exception|   at /.test(answer), `${r.status} ${path} ${body.slice(0, 60)} ${answer.slice(0, 200)}`);
    }
  assert.equal((await owner.post('/site/mint/save', { rev: 0, shop: { name: 'x'.repeat(6e6) } })).status, 413);
  assert.deepEqual(await state(), calm);

  // ---- The helper, which may do much more on the server than the website ----
  for (const name of ['treasure', '..', '../treasure', 'C:\\Windows', '/etc', 'old-shop"/delete site treasure', "old-shop' & del *", 'old-shop\n/site.name:treasure', '']) assert.equal((await owner.post('/old/delete', { slugs: [name] })).status, 400, name);
  const requests = join(old.exchange, 'requests'), ask = body => writeFileSync(join(requests, `${Math.random()}.json`), typeof body === 'string' ? body : JSON.stringify(body));
  const before = old.commands();
  for (const body of ['nonsense', '[]', 'null', { names: ['treasure', '../..', old.base, '/', 'old-shop /site.name:treasure', null, ''] }, { names: 'old-shop' }, { connect: 'evil.example" /delete' }, { connect: 'treasure' }, { connect: 'www.bilalbaddah.com' }, { disconnect: 'bilalbaddah.com' }, { connect: '-x.example' }, { connect: 'a.example\n' }, { connect: "a.example']/x" }]) ask(body);
  await helper();
  assert.equal(old.commands(), before, 'the helper did nothing for forged requests');
  // The folder with the requests is replaced by a link to files of the administrator
  mkdirSync(join(temp, 'private'));
  writeFileSync(join(temp, 'private', 'settings.json'), '{"names":["old-shop"]}');
  renameSync(requests, requests + '-old');
  old.link(requests, join(temp, 'private'));
  await helper();
  assert.deepEqual([old.commands(), readdirSync(join(temp, 'private'))], [before, ['settings.json']]);
  rmSync(requests);
  renameSync(requests + '-old', requests);

  // ---- Guessing the password from many addresses: then only browsers that were signed in before get in ----
  await stop(server);
  server = await start({ SignIn__Strangers: '25' });
  const flood = async (net, all = []) => {
    for (let i = 0; i < 3; i++) all.push(...await Promise.all(Array.from({ length: 10 }, async () => (await guess(`127.0.${net}.${i}`, 'bilaladmin', 'wrong')).status)));
    assert.deepEqual([all.filter(s => s === 401).length, all.filter(s => s === 429).length], [25, 5]);
  };
  await flood(4);
  assert.equal((await guess('127.0.5.1', 'bilaladmin', 'Smoke-Test-Pass-1')).status, 429, 'also with the right password');
  assert.equal((await owner.get('/session')).wrongPasswords, 25, 'the dashboard tells the owner');
  await owner.leave();
  assert.equal((await owner.login('bilaladmin', 'Smoke-Test-Pass-1')).status, 303);
  assert.equal((await guess('127.0.5.2', 'ann', people.ann.password)).status, 303, 'other accounts are not affected');
  assert.equal((await owner.post('/password', { current: 'Smoke-Test-Pass-1', next: 'Another-Pass-2' })).status, 200);
  assert.equal((await guess('127.0.5.3', 'bilaladmin', 'Another-Pass-2')).status, 303, 'a new password starts at nothing');
  await flood(6);
  await owner.leave();
  assert.equal((await owner.login('bilaladmin', 'Another-Pass-2')).status, 303, 'the browser where the password was changed is known');
  await stop(server);
  console.log('OK: every address without sign-in and as another client, hidden files, sign-in tricks, forged requests, code in texts, bad photos, orders, nonsense, the helper, guessing from many addresses.');
});
