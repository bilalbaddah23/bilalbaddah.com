// Run after "dotnet publish -c Release -o out": node tests/real.mjs out
// Real websites: made from a demo or from nothing, a backup every day, deleting and bringing back, the second message
// to a shop that didn't answer, and how the server looks at itself all day.
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, readFileSync, readdirSync, renameSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { address } from './fake-server.mjs';
import { onStage, png } from './harness.mjs';

const photo = png(900, 1200), newer = png(600, 800);
const files = (slug, name) => ({
  [`r-HEAD/${slug}/shop.json`]: JSON.stringify({ name, look: 'soft', city: 'Tyre', whatsapp: '03 123 456', products: [{ name: 'Red dress', price: 45, photos: ['1.png'] }, { name: 'Blue dress', price: 30, old_price: 40, price_is_demo: true, photos: ['2.png'] }], research: { personal_line: 'SECRET LINE' } }),
  [`r-HEAD/${slug}/photos/1.png`]: photo, [`r-HEAD/${slug}/photos/2.png`]: photo,
});
const repos = { 'webbloom-shops-01': { ...files('rose', 'Rose'), ...files('lily', 'Lily'), ...files('mint', 'Mint') } };
const sites = root => [{ name: 'bilalbaddah.com', path: join(root, 'elsewhere'), host: 'bilalbaddah.com' }];
const hosts = { 'bilalbaddah.com': { days: 60 } };
const robot = { 'User-Agent': 'Mozilla/5.0+(compatible; UptimeRobot/2.0; http://www.uptimerobot.com/)' };

await onStage(5320, { repos, sites, hosts, settings: { Health__Every: '0.2' } }, async ({ temp, folder, points, old, run, start, stop, helper, open, Browser }) => {
  await once(run(['--set-admin', 'bilaladmin'], 'Smoke-Test-Pass-1'), 'close');
  await helper();
  let server = await start();
  const owner = new Browser();
  assert.equal((await owner.login('bilaladmin', 'Smoke-Test-Pass-1')).status, 303);
  assert.equal((await owner.add('webbloom-shops-01')).added.length, 3);

  const works = async (answer, what) => { const a = await answer; assert.equal(a.status, 200, `${what}: ${a.error}`); return a; };
  const refuses = async (answer, reason, code = 400) => { const a = await answer; assert.equal(a.status, code, String(reason)); assert.match(a.error, reason); };
  const until = async (what, look) => { for (let i = 0; i < 400; i++) { const found = await look(); if (found) return found; await new Promise(done => setTimeout(done, 50)); } return assert.fail(`This did not happen: ${what}`); };
  const all = () => owner.get('/shops'), listed = async slug => (await all()).shops.find(s => s.slug === slug);
  const edit = slug => owner.get('/site/' + slug), manage = (slug, body = {}, what = '') => owner.post(`/manage/${slug}${what}`, body);
  const save = async (slug, change) => { const { shop, rev } = await edit(slug); change(shop); return owner.post(`/site/${slug}/save`, { rev, shop }); };
  const prices = async slug => (await edit(slug)).shop.products.map(p => [p.price, p.old_price, p.price_is_demo]);
  const order = (slug, code) => open(`/${slug}/order`, { 'Content-Type': 'application/json' }, { method: 'POST', body: JSON.stringify({ code, items: [{ id: 'red-dress', n: 1 }], name: 'Maya', phone: '03 111 222' }) });
  const store = join(temp, 'backups'), backups = slug => owner.get(`/manage/${slug}/backups`), room = slug => join(store, readdirSync(store).find(f => f.startsWith(slug + '.')));
  const kept = slug => readdirSync(room(slug)).filter(f => f.endsWith('.json')).sort().reverse(), photos = slug => readdirSync(join(room(slug), 'files'));

  // ---- From a demo to a real website ----
  assert.deepEqual([(await listed('rose')).real, (await listed('rose')).backup], [false, null]);
  await refuses(manage('rose', { real: true }), /1 product still has a demo price: Blue dress/);
  await works(manage('rose', { real: true, prices: 'right' }), 'rose, with its demo prices as real prices');
  await works(manage('lily', { real: true, prices: 'remove' }), 'lily, without its demo prices');
  const none = undefined;
  assert.deepEqual([await prices('rose'), await prices('lily')], [[[45, none, none], [30, 40, none]], [[45, none, none], [none, none, none]]]);
  assert.equal((await owner.get('/site/rose/versions')).length, 1, 'the version with the demo prices is kept');
  assert.match(readFileSync(join(temp, 'shops', readdirSync(join(temp, 'shops')).find(f => f.startsWith('rose.')), 'shop.json'), 'utf8'), /SECRET LINE/, 'what ChatGPT found out stays');
  assert.doesNotMatch(await (await open('/rose/')).text(), /demo price/i);
  await works(owner.post('/new', { name: 'Nour', slug: ' Nour ', look: 'clean', real: true }), 'a real website without a demo');
  assert.deepEqual((await all()).shops.map(s => [s.slug, s.real]).sort(), [['lily', true], ['mint', false], ['nour', true], ['rose', true]]);
  await refuses(owner.post('/new', { name: 'Health', slug: 'health', look: 'clean' }), /small letters/);

  // The day of the next payment
  await works(owner.post('/shops/rose', { due: '2027-03-01', notes: '120 dollars a year' }), 'payment');
  assert.deepEqual([(await listed('rose')).due, (await listed('lily')).due], ['2027-03-01', null]);
  await refuses(owner.post('/shops/rose', { due: 'soon' }), /not a date/);
  await works(owner.post('/shops/lily', { due: '2027-03-01' }), 'payment of lily');
  await works(owner.post('/shops/lily', { due: '' }), 'no payment');
  assert.equal((await listed('lily')).due, null);

  // ---- A backup comes by itself, only for real websites ----
  await until('a backup of every real website', async () => (await all()).shops.every(s => !s.real || s.backup));
  assert.deepEqual(readdirSync(store).map(f => f.split('.')[0]).sort(), ['lily', 'nour', 'rose']);
  assert.deepEqual([(await backups('rose')).length, photos('rose').length], [1, 1], 'the same photo is kept once');
  await refuses(manage('mint', {}, '/backups'), /Only a real website/);
  for (const path of ['/backups/', '/rose/backups/', `/rose/${kept('rose')[0]}`]) assert.equal((await open(path)).status, 404, path);

  // Things change, an order arrives, and another backup is made
  const [first] = await backups('rose');
  const added = await works(owner.post('/site/rose/photo', newer, { 'Content-Type': 'application/octet-stream' }), 'photo');
  await works(save('rose', s => { s.products.pop(); s.products[0].price = 99; s.products[0].photos = [added.photo ?? { src: added.src, w: added.w, h: added.h }]; s.tagline = 'New words'; }), 'save');
  assert.equal((await order('rose', 'AAA1')).status, 204);
  await works(manage('rose', {}, '/backups'), 'back up now');
  assert.deepEqual([(await backups('rose')).length, photos('rose').length], [2, 2]);
  assert.equal((await order('rose', 'AAA2')).status, 204);

  // The first one comes back. New orders stay, and so does the website of now
  await works(manage('rose', {}, `/backups/${first.id}`), 'bring back');
  assert.deepEqual([await prices('rose'), (await edit('rose')).shop.tagline ?? null], [[[45, none, none], [30, 40, none]], null]);
  assert.deepEqual((await owner.get('/site/rose/orders')).map(o => o.code).sort(), ['AAA1', 'AAA2']);
  assert.equal((await backups('rose')).length, 3, 'the website of now was backed up first');
  assert.equal(Buffer.compare(Buffer.from(await (await open(`/rose/${(await edit('rose')).shop.products[0].photos[0].src}`)).arrayBuffer()), photo), 0);
  assert.deepEqual([(await listed('rose')).notes, (await edit('rose')).owner.other], ['120 dollars a year', true]);
  await works(manage('rose', {}, '/swap'), 'and forward again');
  assert.deepEqual([await prices('rose'), (await edit('rose')).shop.tagline], [[[99, none, none]], 'New words']);
  for (const id of ['20200101000000', '..%2f..%2fshops', 'x']) await refuses(manage('rose', {}, `/backups/${id}`), /no longer exists/);

  // ---- Old ones go: the last one of each day for 30 days, and photos that nothing needs ----
  const stamp = time => new Date(time).toISOString().replace(/\D/g, '').slice(0, 14), morning = new Date().setUTCHours(8, 0, 0, 0), [newest] = kept('rose');
  for (let day = 1; day <= 40; day++) for (const hour of [0, 2]) copyFileSync(join(room('rose'), newest), join(room('rose'), stamp(morning - day * 864e5 + hour * 36e5) + '.json'));
  writeFileSync(join(room('rose'), 'files', 'nobody-needs-this.png'), 'x');
  await works(manage('rose', {}, '/backups'), 'back up and clean up');
  const days = kept('rose').filter(f => f < stamp(morning).slice(0, 8)), names = new Set(days.map(f => f.slice(0, 8)));
  assert.ok(days.length === names.size && names.size >= 28 && names.size <= 30 && days.every(f => f.endsWith('100000.json')), days.join());
  assert.deepEqual([kept('rose').length - days.length, photos('rose').length], [4, 2]);
  // Without a backup of today, one is made
  const today = kept('rose').filter(f => !days.includes(f));
  for (const f of today) rmSync(join(room('rose'), f));
  await until('the backup of today', async () => kept('rose').length > days.length);

  // ---- The client's sign-in and domain, and what the server says about itself ----
  const { password } = await works(manage('rose', { username: 'rose.owner' }, '/login'), 'sign-in'), client = new Browser();
  assert.equal((await client.login('rose.owner', password)).status, 303);
  points['rose.example'] = points['www.rose.example'] = [address];
  hosts['rose.example'] = hosts['www.rose.example'] = { days: 60 };
  await works(manage('rose', { domain: 'rose.example' }, '/domain'), 'domain');
  await works(manage('rose', { connect: true }, '/domain'), 'connect');
  await helper();
  const card = await listed('rose');
  assert.deepEqual([card.domain, card.connected, card.login], ['rose.example', true, 'rose.owner']);

  const health = async (headers, method) => { const r = await open('/health', headers, { method }); return [r.status, await r.text()]; }, fine = [200, 'OK'];
  const says = async (what, reason) => until(what, async () => (await health())[0] === 503 && (await all()).problems.some(p => reason.test(p))), well = what => until(what, async () => (await health())[0] === 200 && !(await all()).problems.length);
  await until('both certificates are looked at', async () => (await owner.get('/server')).certificates.length === 2);
  assert.deepEqual([await health(), await health({}, 'HEAD'), await health({ Host: 'rose.example' }), await health({ Host: 'www.rose.example' })], [fine, [200, ''], fine, fine]);
  assert.equal((await owner.get('/server')).watched, null, 'only an alarm service counts');
  assert.deepEqual(await health(robot), fine);
  assert.ok(Date.now() - new Date((await owner.get('/server')).watched) < 10e3);
  hosts['rose.example'] = { days: 3 };
  await says('a certificate that ends', /^The security certificate of rose\.example ends on \d+ \w+ and was not renewed/);
  assert.deepEqual((await health())[1], 'Something is wrong. The dashboard says what it is.', 'no details for strangers');
  hosts['rose.example'] = { days: 60, name: 'other.example' };
  await says('a wrong certificate', /^rose\.example has the security certificate of another website/);
  hosts['rose.example'] = { days: 60, away: true };
  await says('a domain that points elsewhere', /^rose\.example doesn't open the website of Rose any more/);
  // When the server can't even open its own address, that says nothing about the domain of a client
  hosts['bilalbaddah.com'] = { days: 60, away: true };
  await well('no false alarm');
  hosts['bilalbaddah.com'] = hosts['rose.example'] = { days: 60 };
  await until('everything looked at again', async () => (await owner.get('/server')).certificates.length === 2);
  await well('all is well');
  // The helper stopped: that is said in the dashboard, but it doesn't ring at night
  const state = join(old.exchange, 'status', 'state.json');
  utimesSync(state, new Date(Date.now() - 36e5), new Date(Date.now() - 36e5));
  await until('the helper is missed', async () => (await all()).problems.some(p => /helper on your server is not running/.test(p)));
  assert.deepEqual(await health(), fine);
  utimesSync(state, new Date(), new Date());
  // Other addresses for an alarm service
  assert.deepEqual([(await open('/admin/login', {}, { method: 'HEAD' })).status, (await open('/admin', {}, { method: 'HEAD' })).status, (await open('/', {}, { method: 'HEAD' })).status], [200, 302, 302]);

  // ---- Deleting a real website, and bringing it back ----
  await refuses(owner.post('/delete', { slugs: ['mint', 'rose'] }), /Rose is a real website\. Delete it on the page Real websites/);
  await refuses(manage('mint', {}, '/delete'), /not a real website/);
  await works(manage('rose', {}, '/delete'), 'delete');
  assert.deepEqual([await listed('rose'), (await open('/rose/')).status, (await open('/', { Host: 'rose.example' })).status !== 200], [none, 404, true]);
  assert.equal((await client.go('/admin/api/session')).status, 401, 'the client is signed out');
  assert.ok(!readdirSync(join(temp, 'shops')).some(f => f.startsWith('rose.')) && !existsSync(join(folder, 'App_Data', 'orders', 'rose.json')));
  await helper();
  assert.doesNotMatch(old.read(old.config), /rose\.example/, 'the domain is gone from IIS');
  const [gone] = (await all()).deleted;
  assert.equal(gone.name, 'Rose');
  assert.ok(new Date(gone.until) - new Date(gone.at) > 89 * 864e5);
  // Meanwhile the address can be used by another shop
  assert.deepEqual((await owner.add('webbloom-shops-01', { only: 'rose', restore: true })).added, ['rose']);
  await refuses(owner.post(`/deleted/${gone.key}`, {}), /Rose has the address rose now/);
  await works(owner.post('/delete', { slugs: ['rose'] }), 'delete the other one');
  await works(owner.post(`/deleted/${gone.key}`, {}), 'bring back');
  const back = await listed('rose');
  assert.deepEqual([back.real, back.domain, back.connected, back.login, back.notes, back.due, back.orders, await prices('rose')], [true, 'rose.example', false, 'rose.owner', '120 dollars a year', '2027-03-01', 2, [[99, none, none]]]);
  assert.equal((await client.login('rose.owner', password)).status, 303, 'the client signs in as before');
  assert.deepEqual((await all()).deleted, []);
  assert.deepEqual((await owner.add('webbloom-shops-01')).deleted, [], 'it is a normal shop again');

  // Deleted for ever, and by itself after 90 days
  await works(manage('lily', {}, '/delete'), 'delete lily');
  await works(manage('nour', {}, '/delete'), 'delete nour');
  assert.deepEqual((await all()).deleted.map(d => d.name).sort(), ['Lily', 'Nour']);
  for (const key of ['nothing', '..%2f..%2fshops', 'lily.20270101000000', gone.key]) await refuses(owner.post(`/deleted/${key}/forget`, {}), /not in the list any more/);
  await works(owner.post(`/deleted/${(await all()).deleted.find(d => d.name === 'Lily').key}/forget`, {}), 'forget lily');
  const nour = room('nour');
  for (const f of kept('nour').slice(1)) rmSync(join(nour, f));
  renameSync(join(nour, kept('nour')[0]), join(nour, stamp(Date.now() - 91 * 864e5) + '.json'));
  await until('nour is forgotten after 90 days', async () => !existsSync(nour));
  assert.deepEqual([readdirSync(store).map(f => f.split('.')[0]), (await all()).deleted], [['rose'], []]);

  // ---- A copy for the owner's computer: only real websites, with their orders beside them ----
  const zip = Buffer.from(await (await owner.go('/admin/api/copy')).arrayBuffer()).toString('latin1');
  for (const name of ['rose/shop.json', 'rose/photos/up-', 'rose-orders.json']) assert.ok(zip.includes(name), name);
  for (const name of ['mint/', 'history', 'lily']) assert.ok(!zip.includes(name), name);

  // ---- Someone deletes the files of a real website by hand, while it runs and while it doesn't ----
  const lose = () => { for (const f of readdirSync(join(temp, 'shops')).filter(f => f.startsWith('rose.'))) rmSync(join(temp, 'shops', f), { recursive: true }); };
  const openedBy = async who => { const r = await who.go('/admin/api/site/rose'); return [r.status, (await r.json()).error]; };
  lose();
  await says('missing files', /^The files of Rose are gone/);
  assert.equal((await listed('rose')).broken, true);
  assert.match((await openedBy(owner)).join(), /^500,The files of this website are gone from the server\. Bring back its backup/);
  assert.match((await openedBy(client)).join(), /^500,Something is wrong on the server\. Please tell the person who made your website/);
  await works(manage('rose', {}, `/backups/${(await backups('rose'))[0].id}`), 'bring back what was lost');
  assert.deepEqual([(await all()).problems, (await health())[0]], [[], 200], 'what is repaired is not shown any more');
  assert.deepEqual([(await open('/rose/')).status, await prices('rose'), (await listed('rose')).broken], [200, [[99, none, none]], false]);
  await well('all is well again');
  await stop(server);
  lose();
  server = await start();
  await says('missing files after a restart', /^The files of Rose are gone/);
  assert.match((await openedBy(owner)).join(), /Bring back its backup/);
  await works(manage('rose', {}, '/delete'), 'delete what is lost anyway');
  await well('nothing is missing any more');
  await works(owner.post(`/deleted/${(await all()).deleted[0].key}`, {}), 'and bring it back');
  assert.deepEqual([(await open('/rose/')).status, await prices('rose')], [200, [[99, none, none]]]);

  // ---- The disk is full ----
  await stop(server);
  server = await start({ Health__Room: '9000000000000000000' });
  await says('a full disk', /^The server disk is almost full: \d+\.\d GB left/);
  await stop(server);
  server = await start();

  // ---- The second message to a shop that didn't answer ----
  const mint = async () => { const s = await listed('mint'); return [s.status, !!s.sent, !!s.again]; };
  await works(owner.post('/shops/mint', { status: 'sent' }), 'sent');
  assert.deepEqual(await mint(), ['sent', true, false]);
  await works(owner.post('/shops/mint', { again: true }), 'written again');
  assert.deepEqual(await mint(), ['sent', true, true]);
  await works(owner.post('/shops/mint', { again: false }), 'not sent after all');
  assert.deepEqual(await mint(), ['sent', true, false]);
  await works(owner.post('/shops/mint', { again: true }), 'written again');
  await works(owner.post('/shops/mint', { status: 'new' }), 'back to new');
  assert.deepEqual(await mint(), ['new', false, false]);
  await works(owner.post('/message', { text: ' Hello {name} ', again: 'Hello again {name}' }), 'own texts');
  assert.deepEqual([(await all()).message, (await all()).again], ['Hello {name}', 'Hello again {name}']);
  await works(owner.post('/message', { again: ' ' }), 'the original texts');
  assert.deepEqual([(await all()).message, (await all()).again], [null, null]);

  // A demo again: no more backups, and the ones that are there are not "deleted websites"
  await works(manage('rose', { domain: null, remove: true }, '/domain'), 'remove the domain');
  await works(manage('rose', { real: false }), 'demo again');
  assert.deepEqual([(await listed('rose')).status, (await listed('rose')).backup, (await all()).deleted, (await all()).problems], ['paid', null, [], []]);
  await stop(server);
  console.log('OK: real websites, daily backups, bringing back, deleting, alarm address, certificates, domains, disk, copies, second message.');
});
