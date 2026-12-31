// Run after "dotnet publish -c Release -o out": node tests/editing.mjs out
// Everything that can be done with one website: editing, photos, earlier versions, orders, a new website by hand,
// older pages, a real website, pausing, the client's own sign-in and the client's own domain.
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { address } from './fake-server.mjs';
import { onStage, png } from './harness.mjs';

const photo = png(900, 1200);
const shopOf = name => ({
  name, look: 'soft', colors: { main: '#c2185b' }, city: 'Tyre', instagram: name.toLowerCase() + '.lb', whatsapp: '03 123 456',
  products: [{ name: 'Red dress', price: 45, sizes: ['S', 'M'], photos: ['1.png'] }, { name: 'Blue dress', price: 30, price_is_demo: true, photos: ['2.png'] }],
  research: { followers: 98765, personal_line: 'SECRET LINE', domain_idea: 'rosethorn.com' },
});
const files = slug => ({ [`r-HEAD/${slug}/shop.json`]: JSON.stringify(shopOf(slug[0].toUpperCase() + slug.slice(1))), [`r-HEAD/${slug}/photos/1.png`]: photo, [`r-HEAD/${slug}/photos/2.png`]: photo });
const repos = {
  'webbloom-shops-01': { ...files('rose'), ...files('lily') },
  'old-pages': {
    'r-HEAD/index.html': 'a list of shops', 'r-HEAD/old-style/index.html': '<!doctype html><title>Old Style</title><script src="data.js"></script>', 'r-HEAD/old-style/images/bag.png': photo,
    'r-HEAD/old-style/data.js': 'const site={"name":"Old Style","sector":"Bags","headline":"Bags for every day","ps":[{"id":"bag","title":"Brown bag","img":"images/bag.png"},{"id":"gone","title":"No photo"},{"id":"x","title":"Bad path","img":"../../rose/shop.json"}]};',
  },
  // One of the first shops: a program, with a finished copy of itself in "publish"
  'zaatar-house': Object.fromEntries(['src', 'publish'].flatMap(root => [
    [`r-HEAD/${root}/Program.cs`, 'secret'], [`r-HEAD/${root}/wwwroot/images/jar.png`, photo], [`r-HEAD/${root}/wwwroot/css/site.css`, ':root{--paper:#ffffff;--gold:#88765f;--dark:#111111}body[data-brand="z"]{--paper:#F1EEE5;--dark:#354440}'],
    [`r-HEAD/${root}/Content/catalog.json`, JSON.stringify({
      brand: 'Zaatar House', contactMode: 'whatsapp', phone: '9613111222', displayPhone: '+961 3 111 222', instagram: 'https://www.facebook.com/zaatarhouse/', hours: '10 AM – 7 PM; confirm current visiting hours with the shop',
      hero: '/images/jar.png', category: 'Herbs', tagline: 'Pass the zaatar', marketplace: 'https://example.com/', about: 'We mix zaatar. Every product is listed on Made by Nature, ready to order.',
      branches: [{ name: 'Zgharta Main Road, next to the bakery — as listed in the public bio', mapUrl: 'https://maps.app.goo.gl/abc' }],
      products: [
        { id: 'a', name: 'Green zaatar', collection: 'Zaatar', description: 'Dried thyme with sesame, shown in a jar. Confirm the price with the shop.', price: 6.5, sizes: ['Confirm with the shop'], images: ['/images/jar.png'] },
        { id: 'b', name: 'Green zaatar', collection: 'Zaatar', description: 'Green zaatar, from Zaatar House. Order it on Made by Nature.', images: ['/images/jar.png'] },
        { id: 'c', name: 'No photo', images: ['/images/gone.png'] },
      ],
    })],
  ])),
};
const sites = root => [{ name: 'bilalbaddah.com', path: join(root, 'elsewhere'), host: 'bilalbaddah.com' }, { name: 'treasure' }, { name: 'old-rose', host: 'taken.example' }];

await onStage(5300, { repos, sites }, async ({ temp, folder, points, old, run, start, stop, helper, open, Browser }) => {
  await once(run(['--set-admin', 'bilaladmin'], 'Smoke-Test-Pass-1'), 'close');
  await helper();
  let server = await start();
  const owner = new Browser();
  assert.equal((await owner.login('bilaladmin', 'Smoke-Test-Pass-1')).status, 303);
  assert.deepEqual((await owner.add('webbloom-shops-01')).added.sort(), ['lily', 'rose']);
  assert.deepEqual((await owner.add('old-pages')).added, ['old-style']);

  const text = async (path, headers) => (await open(path, headers)).text();
  const shown = async (slug, headers) => JSON.parse((await text(slug ? `/${slug}/` : '/', headers)).match(/id="data">([\s\S]*?)<\/script>/)[1]);
  const listed = async slug => (await owner.get('/shops')).shops.find(s => s.slug === slug);
  const edit = (slug, who = owner) => who.get('/site/' + slug), manage = (slug, body, what = '') => owner.post(`/manage/${slug}${what}`, body);
  const folderOf = slug => join(temp, 'shops', readdirSync(join(temp, 'shops')).filter(f => f.startsWith(slug + '.')).sort().at(-1));
  const file = async slug => JSON.parse(readFileSync(join(folderOf(slug), 'shop.json'), 'utf8'));
  const status = async (path, who = owner) => (await who.go('/admin/api' + path)).status;
  // Opens the website in the editor, changes something and saves it.
  async function save(slug, change, who = owner) {
    const { shop, rev } = await edit(slug, who);
    change(shop);
    return who.post(`/site/${slug}/save`, { rev, shop });
  }
  const works = async (answer, what) => { const a = await answer; assert.equal(a.status, 200, `${what}: ${a.error}`); return a; };
  const refuses = async (answer, reason, code = 400) => { const a = await answer; assert.equal(a.status, code, String(reason)); assert.match(a.error, reason); return a; };

  // ---- Editing: visitors see it at once, and what ChatGPT found out stays private and is not lost ----
  const site = await edit('rose');
  assert.deepEqual([site.kind, site.real, site.paused, site.base, site.owner.repo, site.owner.idea, site.owner.other], ['data', false, false, '/rose/', 'webbloom-shops-01', 'rosethorn.com', false]);
  assert.deepEqual(site.shop.products.map(p => [p.id, p.price, p.price_is_demo ?? false, p.photos[0].w]), [['red-dress', 45, false, 900], ['blue-dress', 30, true, 900]]);
  assert.deepEqual(Object.keys(site.styles), ['bold', 'soft', 'clean']);
  assert.doesNotMatch(JSON.stringify(site), /SECRET LINE/);
  const saved = await works(save('rose', s => {
    s.name = 'Rosé </script><b>'; s.tagline_ar = 'فساتين'; s.look = 'bold'; s.delivery_fee = 3; s.free_delivery_from = '150'; s.facebook = 'rose.page'; s.research = { personal_line: 'changed' };
    Object.assign(s.products[0], { price: '60.50', old_price: 80, type: 'Dresses', id: 'red-dress' });
    s.products[1].hidden = true;
    s.products.unshift({ name: 'Not ready yet', price: 5 });
  }), 'save');
  assert.equal(saved.rev, site.rev + 1);
  const now = await shown('rose');
  assert.deepEqual([now.name, now.tagline_ar, now.look, now.delivery_fee, now.free_delivery_from, now.facebook], ['Rosé </script><b>', 'فساتين', 'bold', 3, 150, 'https://www.facebook.com/rose.page']);
  assert.deepEqual(now.products.map(p => [p.id, p.price, p.old_price]), [['red-dress', 60.5, 80]], 'hidden products and products without a photo are not shown');
  assert.doesNotMatch(await text('/rose/'), /<b>|SECRET LINE|Blue dress|Not ready/);
  assert.equal((await open('/rose/p/blue-dress')).status, 404);
  assert.equal((await file('rose')).research.personal_line, 'SECRET LINE');
  assert.equal((await listed('rose')).products, 1);

  // Two people at the same time
  const late = await owner.post('/site/rose/save', { rev: site.rev, shop: site.shop });
  assert.deepEqual([late.status, late.conflict], [409, true]);

  // What can't be right is refused and says where. Nothing is saved then.
  for (const [field, product, change] of [
    ['name', null, s => s.name = ' '], ['whatsapp', null, s => s.whatsapp = 'call me'], ['instagram', null, s => s.instagram = 'https://evil.example/x'], ['tiktok', null, s => s.tiktok = 'a b c'],
    ['facebook', null, s => s.facebook = 'https://evil.example/rose'], ['map', null, s => s.map = 'javascript:alert(1)'],
    ['name', 1, s => s.products[1].name = ''], ['price', 1, s => s.products[1].price = 'soon'], ['old_price', 1, s => s.products[1].old_price = 2], ['post', 1, s => s.products[1].post = 'https://evil.example/p/1'],
  ]) {
    const no = await save('rose', change);
    assert.deepEqual([no.status, no.field, no.product], [400, field, product], String(change));
  }
  await refuses(save('rose', s => s.products = Array(401).fill({ name: 'x' })), /400 products/);
  assert.equal((await owner.post('/site/rose/save', { shop: 'text' })).status, 400);
  assert.equal((await edit('rose')).rev, saved.rev);
  assert.equal(await status('/site/nobody'), 404);

  // ---- Photos ----
  const send = (body, slug = 'rose', who = owner) => who.post(`/site/${slug}/photo`, body, { 'Content-Type': 'application/octet-stream' });
  const added = await works(send(png(600, 800)), 'photo');
  assert.match(added.src, /^photos\/up-\d{14}-[0-9a-f]{8}\.png$/);
  assert.deepEqual([added.w, added.h], [600, 800]);
  await refuses(send(Buffer.from('<svg onload="alert(1)">'.padEnd(400))), /not a photo/);
  await refuses(send(Buffer.concat([photo.subarray(0, 8), Buffer.alloc(500)])), /can't be read/);
  await refuses(send(Buffer.concat([photo, Buffer.alloc(12e6)])), /too big/);
  await works(save('rose', s => { s.products[1].photos.unshift(added, { src: '../../App_Data/admin.json' }, { src: '../lily/photos/1.png' }, { src: 'photos/nothing.png' }); s.logo = added; }), 'save with a photo');
  assert.deepEqual((await shown('rose')).products[0].photos.map(p => p.src), [added.src, 'photos/1.png']);
  assert.equal((await open('/rose/' + added.src)).headers.get('content-type'), 'image/png');

  // A big photo that is only a copy of a product photo is the same photo, so the first page doesn't show it twice
  const [same, another] = [await works(send(photo, 'lily'), 'copy'), await works(send(png(1200, 900), 'lily'), 'other')];
  for (const [hero, src] of [[same, 'photos/1.png'], [another, another.src]]) {
    await works(save('lily', s => { s.hero = hero; }), 'big photo');
    assert.equal((await shown('lily')).hero.src, src);
  }

  // ---- Earlier versions ----
  const versions = await owner.get('/site/rose/versions');
  assert.equal(versions.length, 2);
  const first = await owner.get(`/site/rose/versions/${versions[1].id}`);
  assert.deepEqual([first.name, first.products.length], ['Rose', 2]);
  for (const id of ['20200101000000000', '..%2f..%2fshop', 'x']) assert.equal(await status(`/site/rose/versions/${id}`), 404, id);
  assert.equal((await open('/rose/history/' + versions[1].id + '.json')).status, 404);
  await works(owner.post('/site/rose/save', { rev: (await edit('rose')).rev, shop: first }), 'back to the first version');
  assert.equal((await shown('rose')).name, 'Rose');

  // ---- The live preview: only for someone who may edit this website ----
  assert.match((await owner.get('/site/rose/colours?main=%23ff0000&look=bold')).vars, /--main:#/);
  assert.match(await (await owner.go('/rose/?edit')).text(), /data-edit[\s\S]*edit\.js/);
  assert.doesNotMatch(await text('/rose/?edit'), /edit\.js/);
  assert.match(await (await owner.go('/admin/edit/rose')).text(), /\/admin\/edit\.js/);
  assert.equal((await open('/admin/edit/rose')).headers.get('location'), '/admin/login');

  // ---- Orders: the prices are the ones of the shop, whatever the browser sends ----
  await works(save('rose', s => { s.delivery_fee = 3; s.free_delivery_from = 100; s.products[1].hidden = true; }), 'delivery');
  const order = (more, headers) => open('/rose/order', { 'Content-Type': 'application/json', ...headers }, { method: 'POST', body: typeof more === 'string' ? more : JSON.stringify({ code: 'AB12', items: [{ id: 'red-dress', n: 2, size: 'M', price: 1 }], ...more }) });
  assert.equal((await order({ name: ' Maya ', phone: '03 111 222', area: 'Tyre', note: '<b>fast</b>', items: [{ id: 'red-dress', n: 2, size: 'M', price: 1 }, { id: 'blue-dress', n: 1 }, { id: 'nothing', n: 1 }] })).status, 204);
  let orders = await owner.get('/site/rose/orders');
  assert.deepEqual(orders.map(o => [o.code, o.name, o.phone, o.area, o.note, o.lines.map(l => [l.id, l.count, l.price, l.size]), o.delivery, o.total, o.done]), [['AB12', 'Maya', '03 111 222', 'Tyre', '<b>fast</b>', [['red-dress', 2, 45, 'M']], 3, 93, false]]);
  assert.equal((await order({ items: [{ id: 'red-dress', n: 3 }] })).status, 204);
  orders = await owner.get('/site/rose/orders');
  assert.deepEqual(orders.map(o => [o.delivery, o.total]), [[0, 135]], 'pressing Send twice is one order, and delivery is free from 100');
  for (const bad of ['no json', '{}', '[]', { code: '<script>' }, { items: 'x' }, { items: [] }, { items: [{ id: 'blue-dress', n: 1 }] }, { note: 'x'.repeat(40_000) }]) assert.equal((await order(bad)).status, 400, JSON.stringify(bad).slice(0, 60));
  assert.equal((await order({}, { Origin: 'https://evil.example' })).status, 400);
  assert.equal((await owner.go('/rose/order', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: 'TEST1', items: [{ id: 'red-dress' }] }) })).status, 204);
  assert.deepEqual((await owner.get('/site/rose/orders')).map(o => [o.code, o.test ?? false]), [['TEST1', true], ['AB12', false]], 'my own tries are marked');
  await works(owner.post('/site/rose/orders', { code: 'AB12', done: true }), 'done');
  let card = await listed('rose');
  assert.deepEqual([card.orders, card.waiting], [2, 1]);
  await works(owner.post('/site/rose/orders', { code: 'TEST1', delete: true }), 'delete an order');
  assert.deepEqual((await owner.get('/site/rose/orders')).map(o => [o.code, o.done]), [['AB12', true]]);
  // Two products with the same very long name: short addresses that stay the same, and orders that arrive
  const long = 'Oversized double-breasted wool blend winter coat with belt and very warm lining, model 2027';
  await works(save('lily', s => s.products.push(...[1, 2].map(n => ({ name: long, price: n, photos: s.products[0].photos })))), 'long names');
  const ids = async () => Object.fromEntries((await shown('lily')).products.map(p => [p.id, p.price])), were = await ids(), [one, two] = Object.keys(were).slice(-2);
  assert.ok(one.length <= 60 && two === one + '-2', two);
  await works(save('lily', s => s.products.reverse()), 'another order');
  assert.deepEqual(await ids(), were);
  assert.equal((await owner.go('/lily/order', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: 'LONG', items: [{ id: two, n: 1 }] }) })).status, 204);
  await works(save('lily', s => { s.products = s.products.filter(p => p.name !== long).reverse(); s.products.push({ name: 'Bin', photos: s.products[0].photos }); }), 'without them');
  assert.equal(Object.keys(await ids()).at(-1), 'bin-1', 'IIS never opens an address with /bin');
  await works(save('lily', s => { s.products.pop(); }), 'without the bin');

  let accepted = 4;
  while ((await order({ code: 'N' + (1000 + accepted) })).status === 204) accepted++;
  assert.equal(accepted, 12, 'one person can send twelve orders in ten minutes');
  const received = (await owner.get('/site/rose/orders')).length;
  assert.equal(received, 9);

  // ---- A new website by hand ----
  for (const [body, reason] of [[{ slug: 'nour' }, /Write the name/], [{ name: 'Nour', slug: 'No ur' }, /small letters/], [{ name: 'Nour', slug: 'admin' }, /small letters/], [{ name: 'Nour', slug: '../x' }, /small letters/], [{ name: 'Nour', slug: 'rose' }, /already a website/]]) await refuses(owner.post('/new', body), reason);
  await works(owner.post('/new', { name: 'Nour', slug: 'nour', look: 'bold' }), 'new website');
  assert.deepEqual([(await shown('nour')).look, (await edit('nour')).shop.products], ['bold', []]);
  assert.deepEqual(await works(owner.post('/delete', { slugs: ['nour'] }), 'delete').then(a => a.count), 1);
  assert.equal((await open('/nour/')).status, 404);

  // ---- Older ready-made pages move to the WebBloom design, and back ----
  const older = await edit('old-style');
  assert.deepEqual([older.kind, older.shop], ['pages', undefined]);
  await refuses(owner.post('/site/old-style/save', { rev: older.rev, shop: site.shop }), /ready-made pages/);
  await refuses(send(photo, 'old-style'), /ready-made pages/);
  await refuses(manage('old-style', { real: true }), /ready-made pages/);
  await works(manage('old-style', {}, '/editable'), 'make editable');
  assert.deepEqual(await shown('old-style').then(s => [s.name, s.tagline, s.products.map(p => [p.id, p.photos[0].src])]), ['Old Style', 'Bags for every day', [['brown-bag', 'photos/brown-bag.png']]]);
  await works(manage('old-style', {}, '/swap'), 'back to the old pages');
  assert.match(await text('/old-style/'), /<title>Old Style<\/title><script src="data\.js">/);
  await works(manage('old-style', {}, '/swap'), 'and to the new ones');
  assert.equal((await shown('old-style')).products.length, 1);

  // ---- The first shops were programs. Adding one makes an editable shop of it ----
  assert.deepEqual((await owner.add('zaatar-house')).added, ['zaatar-house']);
  const { products: jars, ...house } = JSON.parse(readFileSync(join(folderOf('zaatar-house'), 'shop.json'), 'utf8'));
  assert.deepEqual(house, {
    name: 'Zaatar House', look: 'soft', colors: { main: '#354440', background: '#f1eee5' }, hero: 'photos/green-zaatar.png', sells: 'Herbs', tagline: 'Pass the zaatar', about: 'We mix zaatar.', city: 'Zgharta',
    address: 'Zgharta Main Road, next to the bakery', map: 'https://maps.app.goo.gl/abc', hours: '10 AM – 7 PM', facebook: 'https://www.facebook.com/zaatarhouse/', whatsapp: '9613111222', phone: '+961 3 111 222',
  });
  assert.deepEqual(jars.map(p => [p.id, p.type, p.price, p.text, p.photos]), [['green-zaatar', 'Zaatar', 6.5, 'Dried thyme with sesame.', ['photos/green-zaatar.png']], ['green-zaatar-2', 'Zaatar', undefined, undefined, ['photos/green-zaatar.png']]]);
  assert.deepEqual(readdirSync(folderOf('zaatar-house')).sort(), ['photos', 'shop.json'], 'nothing is left of the program');
  assert.equal((await edit('zaatar-house')).kind, 'data');
  assert.deepEqual((await owner.add('zaatar-house')).updated, ['zaatar-house']);

  // ---- Updating from GitHub never throws away what was edited here ----
  await works(save('lily', s => s.name = 'Lily edited'), 'edit lily');
  let job = await owner.add('webbloom-shops-01');
  assert.deepEqual([job.updated, job.kept.sort()], [[], ['lily', 'rose']]);
  job = await owner.add('webbloom-shops-01', { only: 'lily', replace: true });
  assert.deepEqual([job.updated, (await shown('lily')).name, (await edit('lily')).owner.other], [['lily'], 'Lily', true]);
  await works(manage('lily', {}, '/swap'), 'back to the edited one');
  assert.equal((await shown('lily')).name, 'Lily edited');

  // ---- A copy of the whole website ----
  const copy = await owner.go('/admin/api/manage/rose/copy'), zip = Buffer.from(await copy.arrayBuffer()).toString('latin1');
  assert.match(copy.headers.get('content-disposition'), /rose\.zip/);
  for (const name of ['rose/shop.json', 'rose/photos/1.png', 'rose/' + added.src]) assert.ok(zip.includes(name), name);
  assert.ok(!zip.includes('history'), 'without the earlier versions');

  // ---- A real website: no demo prices, open for Google, safe from one wrong click ----
  assert.equal((await open('/rose/')).headers.get('x-robots-tag'), 'noindex');
  await refuses(manage('rose', { real: true }), /1 product still has a demo price: Blue dress/);
  await works(save('rose', s => delete s.products[1].price_is_demo), 'real price');
  await works(manage('rose', { real: true }), 'real');
  card = await listed('rose');
  assert.deepEqual([card.real, card.status], [true, 'paid']);
  const real = await open('/rose/'), html = await real.text();
  assert.equal(real.headers.get('x-robots-tag'), null);
  assert.match(html, / data-real[\s\S]*rel="canonical"[\s\S]*application\/ld\+json/);
  await refuses(save('rose', s => s.products[1].price_is_demo = true), /demo price/);
  await refuses(owner.post('/delete', { slugs: ['lily', 'rose'] }), /real website/);
  assert.ok(await listed('lily'), 'nothing at all was deleted');
  assert.deepEqual((await owner.add('webbloom-shops-01', { only: 'rose', replace: true })).kept, ['rose']);

  // ---- Paused: visitors see a short note, the editor still works ----
  await works(manage('rose', { paused: true }), 'pause');
  const closed = await open('/rose/p/red-dress');
  assert.deepEqual([closed.status, closed.headers.get('x-robots-tag'), /Red dress/.test(await closed.text())], [503, 'noindex', false]);
  assert.equal((await order({ code: 'LATE' })).status, 405);
  assert.equal((await owner.go('/rose/?edit')).status, 200);
  await works(manage('rose', { paused: false }), 'open again');
  assert.equal((await open('/rose/')).status, 200);

  // ---- The client's own sign-in ----
  const login = (slug, username) => manage(slug, { username }, '/login');
  await refuses(login('rose', 'x'), /3 to 60 letters/);
  await refuses(login('rose', 'BilalAdmin'), /your own username/);
  const { password } = await works(login('rose', 'rose.owner'), 'client sign-in');
  assert.match(password, /^[a-z2-9]{4}-[a-z2-9]{4}-[a-z2-9]{4}$/);
  await refuses(login('lily', 'Rose.Owner'), /already uses this username/);
  assert.ok(!readFileSync(join(folder, 'App_Data', 'shops.json'), 'utf8').includes(password), 'only a hash is kept');
  const client = new Browser(), second = new Browser();
  assert.equal((await client.login('rose.owner', password)).status, 303);
  assert.equal((await second.login('ROSE.owner', password)).status, 303);
  assert.equal(client.shop, 'rose');
  assert.match(await (await client.go('/admin')).text(), /\/admin\/edit\.js/);
  assert.equal((await client.go('/admin/edit/lily')).headers.get('location'), '/admin');
  const own = await edit('rose', client);
  assert.equal(own.owner, undefined, 'the client does not see what is only for the owner');
  await works(save('rose', s => s.hours = 'Every day 10 to 8', client), 'the client saves');
  await works(send(photo, 'rose', client), 'the client adds a photo');
  assert.equal((await shown('rose')).hours, 'Every day 10 to 8');
  assert.equal((await client.get('/site/rose/orders')).length, received);

  // ... and nothing else
  for (const path of ['/shops', '/import', '/old', '/server', '/copy', '/manage/rose/domain', '/manage/rose/copy', '/manage/rose/backups', '/site/lily', '/site/lily/versions', '/site/lily/orders', '/site/lily/colours']) assert.equal(await status(path, client), 403, path);
  for (const path of ['/shops/rose', '/delete', '/message', '/new', '/import', '/old/delete', '/manage/rose', '/manage/rose/login', '/manage/rose/domain', '/manage/rose/swap', '/manage/rose/editable', '/manage/rose/delete', '/manage/rose/backups', '/manage/rose/backups/20270101000000', '/deleted/rose.20270101000000', '/deleted/rose.20270101000000/forget', '/manage/lily', '/site/lily/save', '/site/lily/photo', '/site/lily/orders'])
    assert.equal((await client.post(path, { slugs: ['lily'], paused: true, name: 'x', slug: 'xx' })).status, 403, path);
  assert.doesNotMatch(await (await client.go('/lily/?edit')).text(), /edit\.js/);
  assert.equal((await listed('lily')).paused, false);

  // A new password signs out the other devices, and the owner can always give a new one
  await works(client.post('/password', { current: password, next: 'my-new-password' }), 'the client changes the password');
  assert.equal(await status('/session', second), 401);
  await client.renew();
  assert.equal(await status('/session', client), 200);
  const again = await works(login('rose', 'rose.owner'), 'new password from the owner');
  assert.equal(await status('/session', client), 401);
  assert.equal((await client.login('rose.owner', 'my-new-password')).status, 401);

  // ---- The client's own domain ----
  const domain = (slug, body) => manage(slug, body, '/domain'), look = async (slug, check = '') => owner.get(`/manage/${slug}/domain${check}`);
  await refuses(domain('lily', { domain: 'lily.example' }), /real website first/);
  for (const bad of ['rose', '', 'shop.bilalbaddah.com', 'bilalbaddah.com', 'rose boutique.com', '-rose.com', 'rose.com;del', '203.0.113.10']) await refuses(domain('rose', { domain: bad }), /Write the domain like this/);
  await refuses(domain('rose', { connect: true }), /Write the domain first/);
  let seen = await works(domain('rose', { domain: 'https://www.Rose.example/shop?x=1' }), 'domain');
  assert.deepEqual([seen.domain, seen.address, seen.helper, seen.connected, seen.records.map(r => [r.name, r.ok])], ['rose.example', address, 'ok', false, [['@', false], ['www', false]]]);

  // Too early: the domain doesn't point here yet
  await works(domain('rose', { connect: true }), 'connect too early');
  assert.equal((await look('rose')).busy, true);
  await helper();
  seen = await look('rose');
  assert.deepEqual([seen.busy, seen.connected], [false, false]);
  assert.match(seen.problem, /doesn't point to this server yet/);
  assert.doesNotMatch(old.commands(), /wacs/);

  // Now it does
  points['rose.example'] = points['www.rose.example'] = [address];
  assert.deepEqual((await look('rose', '?check=true')).records.map(r => r.ok), [true, true]);
  assert.equal((await open('/', { Host: 'rose.example' })).status, 200, 'the website opens on the domain before the certificate is there');
  assert.equal((await open('/rose/')).status, 200);
  const before = old.read(old.config);
  await works(domain('rose', { connect: true }), 'connect');
  await helper();
  seen = await look('rose');
  assert.deepEqual([seen.connected, seen.www, seen.problem], [true, true, null]);
  assert.match(old.commands(), /wacs --source iis --siteid 1 --host rose\.example,www\.rose\.example --id webbloom-rose\.example --installation iis --emailaddress test@example\.org --accepttos\n/);
  assert.match(old.read(old.config), /\*:443:www\.rose\.example/);

  // The website at the top of its own domain
  const at = { Host: 'rose.example' };
  assert.equal((await open('/rose/p/red-dress?x=1')).headers.get('location'), 'https://rose.example/p/red-dress?x=1');
  assert.equal((await open('/shop', { Host: 'www.rose.example' })).headers.get('location'), 'http://rose.example/shop');
  assert.equal((await shown('', at)).name, 'Rose');
  const top = await text('/p/red-dress', at);
  assert.match(top, /data-base="\/"[\s\S]*rel="canonical" href="https:\/\/rose\.example\/p\/red-dress"/);
  assert.match(top, /<script src="\/_\/shop\.js/);
  assert.match(await text('/robots.txt', at), /Disallow: \/admin\nSitemap: http:\/\/rose\.example\/sitemap\.xml/);
  assert.match(await text('/sitemap.xml', at), /<loc>http:\/\/rose\.example\/p\/red-dress<\/loc>/);
  for (const path of ['/lily/', '/admin.json', '/App_Data/shops.json', '/web.config']) assert.equal((await open(path, at)).status, 404, path);
  assert.equal((await edit('rose')).link, 'https://rose.example');

  // The client signs in there. The owner's account doesn't work on a client's domain.
  const there = new Browser('rose.example');
  assert.equal((await there.login('bilaladmin', 'Smoke-Test-Pass-1')).status, 401);
  assert.equal((await there.login('rose.owner', again.password)).status, 303);
  assert.equal((await edit('rose', there)).base, '/');
  await works(save('rose', s => s.notice = 'Open on Sunday', there), 'saving on the own domain');
  assert.equal((await shown('', at)).notice, 'Open on Sunday');
  assert.equal(await status('/shops', there), 403);
  await works(manage('rose', { remove: true }, '/login'), 'remove the sign-in');
  assert.equal(await status('/session', there), 404, 'without a client sign-in there is no dashboard on the domain');
  assert.equal((await open('/admin/login', at)).status, 404);

  // A second website: the same domain, a domain of an old website, and a certificate that fails
  await works(save('lily', s => s.products.forEach(p => delete p.price_is_demo)), 'real prices');
  await works(manage('lily', { real: true }), 'lily is real');
  await refuses(domain('lily', { domain: 'rose.example' }), /Rose already uses this domain/);
  points['taken.example'] = points['nocert.example'] = [address];
  for (const [name, reason] of [['taken.example', /The old website old-rose on this server still uses this domain/], ['nocert.example', /certificate could not be made/]]) {
    await works(domain('lily', { domain: name }), name);
    await works(domain('lily', { connect: true }), name);
    await helper();
    seen = await look('lily');
    assert.equal(seen.connected, false);
    assert.match(seen.problem, reason);
    await works(domain('lily', { remove: true }), name);
    await helper();
  }
  assert.doesNotMatch(old.read(old.config), /nocert/);
  await refuses(manage('rose', { real: false }), /Remove the own domain first/);

  // Requests made by hand, as if the website was broken into: the helper refuses them itself
  const config = old.read(old.config);
  for (const [i, wish] of [{ connect: 'bilalbaddah.com' }, { disconnect: 'bilalbaddah.com' }, { connect: 'new.treasure.com' }, { connect: 'a b' }, { disconnect: 'taken.example' }, { connect: "x.example']" }].entries()) writeFileSync(join(old.exchange, 'requests', `forged${i}.json`), JSON.stringify(wish));
  points['bilalbaddah.com'] = points['new.treasure.com'] = [address];
  await helper();
  assert.equal(old.read(old.config), config);

  // ---- Everything is still there after a restart ----
  await stop(server);
  assert.doesNotMatch(server.log, /fail:|crit:|Unhandled/, server.log);
  server = await start();
  card = await listed('rose');
  assert.deepEqual([card.real, card.domain, card.orders, (await shown('', at)).notice, (await owner.get('/site/rose/versions')).length > 5], [true, 'rose.example', received, 'Open on Sunday', true]);

  // The domain goes away again, and everything that belongs to it
  await works(domain('rose', { remove: true }), 'remove the domain');
  await helper();
  assert.equal(old.read(old.config), before);
  assert.deepEqual(readdirSync(old.renewals).sort(), ['bilalbaddah.com', 'old-rose', 'treasure'].map(n => n + '.renewal.json'));
  assert.equal((await open('/rose/')).status, 200);
  assert.equal((await open('/', at)).headers.get('location'), '/admin');

  // Back to a demo, and deleted with its orders
  assert.ok(existsSync(join(folder, 'App_Data', 'orders', 'rose.json')));
  await works(manage('rose', { real: false }), 'demo again');
  await works(owner.post('/delete', { slugs: ['rose'] }), 'delete');
  assert.ok(!existsSync(join(folder, 'App_Data', 'orders', 'rose.json')));
  assert.equal((await open('/rose/')).status, 404);
  assert.doesNotMatch(server.log, /fail:|crit:|Unhandled/, server.log);
  console.log('OK: editing, photos, earlier versions, preview, orders, new website, older pages, GitHub updates, copy, real website, pause, client sign-in, own domain.');
});
