// Run after "dotnet publish -c Release -o out": node tests/sign-in.mjs out
// The owner's two-step sign-in: after the password a code from an app on the phone, or a backup code.
import { createHash, createHmac } from 'node:crypto';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { onStage } from './harness.mjs';

// What an authenticator app shows (RFC 6238), now or some half minutes later.
const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567', app = (key, later = 0, now = Date.now()) => {
  const bits = [...key].map(c => letters.indexOf(c).toString(2).padStart(5, '0')).join(''), time = Buffer.alloc(8);
  time.writeBigInt64BE(BigInt(Math.floor(now / 30e3) + later));
  const hash = createHmac('sha1', Buffer.from(bits.match(/.{8}/g).map(b => parseInt(b, 2)))).update(time).digest();
  return String((hash.readUInt32BE(hash[19] & 15) & 0x7fffffff) % 1e6).padStart(6, '0');
};
const example = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', newKey = () => Array.from({ length: 32 }, () => letters[Math.floor(Math.random() * 32)]).join('');
assert.deepEqual([59, 1111111109, 20000000000].map(s => app(example, 0, s * 1000)), ['287082', '081804', '353130'], 'the examples in RFC 6238');
// Waits when the code is about to change, for the checks that need the same half minute.
const calm = async () => { const left = 30e3 - Date.now() % 30e3; if (left < 5e3) await new Promise(r => setTimeout(r, left + 100)); };

await onStage(5340, { repos: {}, sites: () => [] }, async ({ folder, run, start, stop, open, Browser }) => {
  const file = () => readFileSync(join(folder, 'App_Data', 'admin.json'), 'utf8'), user = 'bilaladmin';
  let pass = 'Smoke-Test-Pass-1', visitors = 1;
  const reset = async password => { const child = run(['--set-admin', user], password), [code] = await once(child, 'close'); assert.equal(code, 0, child.log); return child.log; };
  // Everyone here comes from another address, because wrong codes count for each address.
  const someone = () => new Browser(undefined, `127.0.1.${++visitors}`);
  const halfway = async (who = someone(), next) => { assert.match((await who.login(user, pass, next)).headers.get('location'), /^\/admin\/login\/code/); return who; };
  const status = async (who, path = '/session') => (await who.go('/admin/api' + path)).status;
  await reset(pass);
  let server = await start();
  const admin = someone(), other = someone();
  assert.equal((await admin.login(user, pass)).headers.get('location'), '/admin', 'only the password');
  await other.login(user, pass);
  const change = (what, more) => admin.post('/two-step', { do: what, password: pass, ...more });
  const works = async promise => { const r = await promise; assert.equal(r.status, 200, r.error); await admin.renew(); return r; };

  // Turning it on needs the password, and a code that fits
  const key = newKey();
  assert.match((await change('on', { key, code: app(key), password: 'nope' })).error, /password is incorrect/);
  for (const wrong of [{ key, code: app(key, 9) }, { key, code: app(key, -9) }, { key, code: '' }, { key }, { code: app(key) }, { key: key.slice(1), code: app(key) }, { key: key.toLowerCase(), code: app(key) }])
    assert.match((await change('on', wrong)).error, /code is wrong or too old/, JSON.stringify(wrong));
  assert.equal((await change('codes')).status, 400, 'no backup codes without it');
  assert.equal((await admin.get('/session')).backupCodes, null);
  assert.equal(await status(other), 200);
  await calm();
  const { codes } = await works(change('on', { key, code: app(key, -1) }));
  assert.equal(new Set(codes).size, 8);
  assert.ok(codes.every(code => /^\d{10}$/.test(code)));
  assert.equal(admin.backupCodes, 8);
  assert.equal(await status(other), 401, 'every other browser is signed out');
  assert.ok(![key, ...codes].some(secret => file().includes(secret)), 'the file does not show the key or the codes');

  // The password alone opens nothing
  const first = await halfway(someone(), '/admin/edit/rose');
  assert.equal(await status(first), 401);
  assert.equal((await first.go('/admin')).headers.get('location'), '/admin/login');
  const thief = someone();
  thief.jar.set('bb_admin', first.jar.get('bb_code'));
  assert.equal(await status(thief), 401, 'the cookie of the first step is not a sign-in');
  assert.equal((await open('/admin/login/code')).headers.get('location'), '/admin/login', 'nobody skips the password');
  const page = await (await first.go('/admin/login/code?next=%2Fadmin%2Fedit%2Frose')).text();
  assert.match(page, /name="code"[^>]*autocomplete="one-time-code"/);
  assert.doesNotMatch(page, /type="password"|\{\{/);
  assert.doesNotMatch(await (await open('/admin/login')).text(), /name="code"|\{\{/);

  // Then a code from the app. Each works once, and the next one is accepted because clocks are never exactly the same
  await calm();
  const now = app(key), next = app(key, 1);
  for (const wrong of ['12', '', app(key, 2), app(key, -2), app(key, -1)]) assert.equal((await first.code(wrong)).status, 401, `"${wrong}"`);
  const inside = await first.code(`${now.slice(0, 3)} ${now.slice(3)}`, { next: '/admin/edit/rose' });
  assert.equal(inside.headers.get('location'), '/admin/edit/rose');
  assert.equal(await status(first), 200);
  assert.ok(!first.jar.has('bb_code'));
  const again = await halfway(), refused = await again.code(now);
  assert.equal(refused.status, 401);
  assert.match(await refused.text(), /wrong or was used already/);
  assert.equal((await again.code(next, { next: '//evil.example' })).headers.get('location'), '/admin');

  // A backup code works once, also typed in groups or with Arabic digits
  const lost = await halfway();
  assert.equal((await lost.code(`${codes[0].slice(0, 5)} ${codes[0].slice(5)}`)).status, 303);
  assert.equal(lost.backupCodes, 7);
  assert.equal((await (await halfway()).code(codes[0])).status, 401);
  assert.equal((await (await halfway()).code([...codes[1]].map(d => '٠١٢٣٤٥٦٧٨٩'[d]).join(''))).status, 303);
  const twins = [await halfway(), await halfway()];
  assert.deepEqual((await Promise.all(twins.map(t => t.code(codes[2])))).map(r => r.status).sort(), [303, 401], 'two at the same moment');

  // A device that isn't asked again. A new password asks every device once more, and keeps the two steps
  const laptop = await halfway(), known = await laptop.code(codes[3], { device: '1' }), cookie = known.headers.getSetCookie().find(c => c.startsWith('bb_device='));
  assert.match(cookie, /path=\/admin\/login; samesite=strict; httponly/i);
  assert.equal(Math.round((new Date(cookie.match(/expires=([^;]+)/i)[1]) - Date.now()) / 864e5), 30);
  await laptop.go('/admin/logout', { method: 'POST', headers: { 'X-CSRF-TOKEN': laptop.csrf } });
  assert.equal((await laptop.login(user, 'wrong')).status, 401, 'the password is still needed');
  assert.equal((await laptop.login(user, pass)).headers.get('location'), '/admin');
  thief.jar.set('bb_admin', laptop.jar.get('bb_device'));
  assert.equal(await status(thief), 401, 'the cookie of a known device is not a sign-in');
  await works(admin.post('/password', { current: pass, next: 'Another-Pass-22' }));
  pass = 'Another-Pass-22';
  assert.equal(admin.backupCodes, 4);
  assert.equal(await status(laptop), 401);
  await halfway(laptop);

  // New backup codes replace the old ones
  const { codes: fresh } = await works(change('codes'));
  assert.equal((await (await halfway()).code(codes[4])).status, 401);
  assert.equal((await (await halfway()).code(fresh[0])).status, 303);

  // A client signs in as before and can't touch this
  await works(admin.post('/new', { name: 'Rose', slug: 'rose', look: 'soft', real: true }));
  const { password } = await works(admin.post('/manage/rose/login', { username: 'rose.owner' })), client = someone();
  assert.equal((await client.login('rose.owner', password)).headers.get('location'), '/admin');
  assert.equal((await client.post('/two-step', { do: 'off', password })).status, 403);
  assert.equal(client.backupCodes, null);

  // Guessing: ten from one address in fifteen minutes, thirty from everywhere in a day. The owner sees it, and still
  // gets in with a backup code
  const before = admin.wrongCodes, guess = async (who, times) => { const all = []; for (let i = 0; i < times; i++) all.push((await who.code(app(key, 10 + i))).status); return all; };
  const crowd = [await halfway(), await halfway(), await halfway(), await halfway()];
  assert.equal(before, 0, 'a wrong backup code is not a guess');
  assert.deepEqual(await guess(crowd[0], 11), [...Array(10).fill(401), 429]);
  assert.deepEqual(await guess(crowd[1], 10), Array(10).fill(401));
  assert.deepEqual(await guess(crowd[2], 10), Array(10).fill(401));
  assert.equal((await admin.get('/session')).wrongCodes, 30);
  const stopped = await crowd[3].code(app(key));
  assert.equal(stopped.status, 429);
  assert.match(await stopped.text(), /Too many wrong codes today. Type a backup code/);
  assert.equal((await crowd[3].code(fresh[1])).status, 303);
  await works(admin.post('/password', { current: pass, next: 'Third-Pass-333' }));
  pass = 'Third-Pass-333';
  assert.equal(admin.wrongCodes, 0, 'with a new password it starts again');

  // Off, and on again with a new phone
  assert.equal((await change('off', { password: 'nope' })).status, 400);
  await works(change('off'));
  assert.equal(admin.backupCodes, null);
  assert.equal((await someone().login(user, pass)).headers.get('location'), '/admin');
  const second = newKey();
  await works(change('on', { key: second, code: app(second) }));
  assert.equal((await (await halfway()).code(app(second, 1))).status, 303);

  // The key is only readable with the server's own keys. Without them the page says what to do
  await stop(server);
  rmSync(join(folder, 'App_Data', 'keys'), { recursive: true });
  server = await start();
  const moved = await halfway();
  assert.match(await (await moved.go('/admin/login/code')).text(), /can&#x27;t check your codes any more.*--set-admin/);
  assert.match(await reset('Fourth-Pass-4444'), /two-step sign-in is off now/);
  pass = 'Fourth-Pass-4444';
  assert.equal((await someone().login(user, pass)).headers.get('location'), '/admin');
  assert.doesNotMatch(server.log, /fail:|crit:|Unhandled/, server.log);

  // The QR code has the same squares as the library "qrcode" draws for this text
  const { qr } = await import('data:text/javascript,' + encodeURIComponent(await (await open('/admin/qr.js')).text()));
  assert.equal(createHash('sha1').update(qr(`otpauth://totp/bilalbaddah.com:bilaladmin?secret=${example}&issuer=bilalbaddah.com`)).digest('hex'), 'bfe18feb9717a8eba9b6814e14100669f019c39b');
  console.log('OK: two-step sign-in, backup codes, known devices, limits, a lost phone and the QR code.');
});
