// Run after "dotnet publish -c Release". Works on a temporary copy of the release.
// Usage: node tests/smoke.mjs [publish folder]
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { mkdtemp, cp, readFile, rm, readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { request } from 'node:http';

const source = resolve(process.argv[2] || 'bin/Release/net10.0/publish');
await Promise.all(['Portfolio.dll', 'web.config', 'Content/profile.json'].map(name => readFile(join(source, name))));
const base = 'http://127.0.0.1:5286';
const folder = await mkdtemp(join(tmpdir(), 'portfolio-smoke-'));
const children = [];
const env = { ...process.env, ASPNETCORE_ENVIRONMENT: 'Production', DOTNET_NOLOGO: '1' };

function run(args, input) {
  const child = spawn('dotnet', ['Portfolio.dll', ...args], { cwd: folder, windowsHide: true, env });
  children.push(child);
  if (input !== undefined) { child.stdin.write(input + '\n'); child.stdin.end(); }
  return child;
}
async function start() {
  const child = run(['--urls', base]);
  let log = '';
  child.stdout.on('data', b => log += b);
  child.stderr.on('data', b => log += b);
  for (let i = 0; i < 150; i++) {
    if (child.exitCode != null) break;
    try { await fetch(base + '/robots.txt'); return; } catch { await new Promise(r => setTimeout(r, 100)); }
  }
  throw Error(log || 'Server did not start');
}

// Minimal browser: keeps cookies, never follows redirects.
class Browser {
  jar = new Map();
  async go(path, init = {}) {
    const headers = { ...init.headers, Cookie: [...this.jar].map(([k, v]) => `${k}=${v}`).join('; ') };
    const r = await fetch(base + path, { ...init, headers, redirect: 'manual' });
    for (const c of r.headers.getSetCookie()) {
      const [pair] = c.split(';'); const i = pair.indexOf('=');
      const name = pair.slice(0, i), value = pair.slice(i + 1);
      if (value) this.jar.set(name, value); else this.jar.delete(name);
    }
    return r;
  }
  async login(username, password, next = '') {
    const page = await (await this.go('/admin/login')).text();
    const csrf = page.match(/name="csrf" value="([^"]+)"/)?.[1];
    assert.ok(csrf, 'login form has a CSRF token');
    return this.go('/admin/login', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ csrf, username, password, next }),
    });
  }
}

try {
  await cp(source, folder, { recursive: true });
  await rm(join(folder, 'App_Data'), { recursive: true, force: true });
  await start();

  // Private by default: visitors are only ever sent to the sign-in page
  const visitor = new Browser();
  for (const [path, next] of [['/', ''], ['/cv', '/cv'], ['/profile', '/profile'], ['/cv?print=1', '/cv?print=1'], ['/assets/knot.webp', '/assets/knot.webp'],
    ['/assets/og.jpg', '/assets/og.jpg'], ['/site.js', '/site.js'], ['/sitemap.xml', '/sitemap.xml'], ['/missing-page', '/missing-page']]) {
    const r = await visitor.go(path);
    assert.equal(r.status, 302, path);
    assert.equal(r.headers.get('location'), next ? '/admin/login?next=' + encodeURIComponent(next) : '/admin/login', path);
    assert.equal(r.headers.get('x-robots-tag'), 'noindex, nofollow', path);
  }
  for (const path of ['/style.css', '/admin.css', '/login.js', '/favicon.ico', '/robots.txt', '/assets/bb.svg', '/assets/inter.woff2', '/admin/login']) {
    assert.equal((await visitor.go(path)).status, 200, 'sign-in page needs ' + path);
  }
  assert.equal((await visitor.go('/profile', { method: 'PUT' })).status, 401);
  // fetch() cannot set Host, so use node:http like IIS would receive it
  const www = await new Promise((ok, fail) => request(base + '/cv', { headers: { Host: 'www.bilalbaddah.com' } }, r => { r.resume(); ok(r); }).on('error', fail).end());
  assert.equal(www.statusCode, 301);
  assert.equal(www.headers.location, 'http://bilalbaddah.com/cv');
  const css = await fetch(base + '/style.css', { headers: { 'Accept-Encoding': 'br' } });
  assert.equal(css.headers.get('content-encoding'), 'br');
  assert.equal(css.headers.get('cache-control'), 'no-cache');

  // Dashboard before an account exists: no form, no way in
  const guest = new Browser();
  const setupPage = await (await guest.go('/admin/login')).text();
  assert.match(setupPage, /set up yet/);
  assert.match(setupPage, /This website is private/);
  assert.doesNotMatch(setupPage, /type="password"/);

  // Create the account the same way the server install does
  const setup = run(['--set-admin', 'bilaladmin'], 'Smoke-Test-Pass-1');
  const [code] = await once(setup, 'close');
  assert.equal(code, 0);

  assert.equal((await guest.go('/admin')).headers.get('location'), '/admin/login');
  assert.equal((await guest.go('/admin/api/profile')).status, 401);
  assert.equal((await guest.go('/admin/api/profile', { method: 'PUT' })).status, 401);
  const noToken = await guest.go('/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'username=bilaladmin&password=Smoke-Test-Pass-1' });
  assert.equal(noToken.status, 400, 'login without CSRF token is refused');

  // Wrong password, then the right one, returning to the page that was asked for
  const bad = await guest.login('bilaladmin', 'wrong-password');
  assert.equal(bad.status, 401);
  assert.match(await bad.text(), /Incorrect username or password/);
  const admin = new Browser();
  const ok = await admin.login('BilalAdmin', 'Smoke-Test-Pass-1', '/cv');
  assert.equal(ok.status, 303);
  assert.equal(ok.headers.get('location'), '/cv');
  const cookie = ok.headers.getSetCookie().find(c => c.startsWith('bb_admin='));
  assert.match(cookie, /httponly/i);
  assert.match(cookie, /path=\/(;|$)/i);
  assert.match(cookie, /samesite=lax/i);
  for (const path of ['/', '/cv', '/assets/knot.webp']) assert.equal((await admin.go(path)).status, 200, 'owner sees ' + path);
  assert.equal((await admin.go('/admin/login?next=//evil.example')).headers.get('location'), '/admin', 'no open redirect');
  assert.equal((await admin.go('/admin/login?next=/cv')).headers.get('location'), '/cv');
  const dash = await admin.go('/admin');
  assert.equal(dash.status, 200);
  assert.equal(dash.headers.get('cache-control'), 'no-store');
  const session = await (await admin.go('/admin/api/session')).json();
  assert.equal(session.user, 'bilaladmin');
  assert.equal(session.source, 'default');
  assert.equal(session.private, true);

  // Make the site public
  const visibility = (priv, token = session.csrf) => admin.go('/admin/api/visibility', {
    method: 'POST', body: JSON.stringify({ private: priv }), headers: { 'Content-Type': 'application/json', 'X-CSRF-TOKEN': token },
  });
  assert.equal((await visibility(false, 'forged')).status, 400);
  const madePublic = await visibility(false);
  assert.equal(madePublic.status, 200);
  assert.equal((await madePublic.json()).private, false);
  assert.match(await (await fetch(base + '/admin/login')).text(), /Back to the portfolio/);

  // Public site
  for (const path of ['/', '/cv', '/profile', '/robots.txt', '/sitemap.xml', '/favicon.ico', '/assets/knot.webp', '/assets/knot-700.webp',
    '/assets/og.jpg', '/assets/apple-touch-icon.png', '/sculpture.js', '/site.js', '/cv.js', '/admin.js', '/login.js', '/assets/inter.woff2']) {
    assert.equal((await fetch(base + path)).status, 200, path);
  }
  assert.equal((await fetch(base + '/', { method: 'HEAD' })).status, 200, 'HEAD /');
  const home = await (await fetch(base + '/')).text();
  assert.match(home, /<script type="application\/json" id="profile-data">\{/);
  assert.match(home, /"@type":"Person"/);
  const notFound = await fetch(base + '/missing-page');
  assert.equal(notFound.status, 404);
  assert.match(await notFound.text(), /Page not found/);
  for (const path of ['/Content/profile.json', '/App_Data/admin.json', '/web.config', '/Portfolio.dll', '/appsettings.json']) {
    assert.equal((await fetch(base + path)).status, 404, path);
  }

  // Save a change
  const response = await admin.go('/admin/api/profile');
  const data = await response.json(), version = response.headers.get('etag');
  const put = (payload, extra = {}) => admin.go('/admin/api/profile', {
    method: 'PUT', body: JSON.stringify(payload),
    headers: { 'Content-Type': 'application/json', 'If-Match': version, 'X-CSRF-TOKEN': session.csrf, ...extra },
  });
  assert.equal((await put(data, { 'X-CSRF-TOKEN': 'forged' })).status, 400, 'forged CSRF token');
  assert.equal((await put(data, { Origin: 'https://evil.example' })).status, 403, 'foreign origin');
  assert.equal((await put({ ...data, github: 'javascript:alert(1)' })).status, 400);
  assert.equal((await put({ ...data, projects: [] })).status, 400);
  assert.equal((await put({ ...data, name: 'Test <b>& Preview' })).status, 200);
  assert.equal((await put(data)).status, 409, 'stale version is refused');
  assert.match(await (await fetch(base + '/')).text(), /Test &lt;b&gt;&amp; Preview/);
  assert.equal((await (await fetch(base + '/profile')).json()).name, 'Test <b>& Preview');
  assert.doesNotMatch(await (await fetch(base + '/')).text(), /<b>& Preview/);
  const backups = await (await admin.go('/admin/api/backups')).json();
  assert.equal(backups.length, 1);
  assert.equal((await (await admin.go('/admin/api/backups/' + backups[0].id)).json()).name, data.name);
  assert.equal((await admin.go('/admin/api/backups/..%2Fadmin')).status, 404);
  assert.equal((await (await admin.go('/admin/api/session')).json()).source, 'dashboard');
  assert.equal(JSON.parse(await readFile(join(folder, 'App_Data/profile.json'), 'utf8')).name, 'Test <b>& Preview');

  // Password change signs out other sessions
  const other = new Browser();
  assert.equal((await other.login('bilaladmin', 'Smoke-Test-Pass-1')).status, 303);
  const change = body => admin.go('/admin/api/password', {
    method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json', 'X-CSRF-TOKEN': session.csrf },
  });
  assert.equal((await change({ current: 'nope', next: 'Another-Pass-22' })).status, 400);
  assert.equal((await change({ current: 'Smoke-Test-Pass-1', next: 'short' })).status, 400);
  assert.equal((await change({ current: 'Smoke-Test-Pass-1', next: 'Another-Pass-22' })).status, 200);
  assert.equal((await admin.go('/admin/api/session')).status, 200, 'the changing session stays signed in');
  assert.equal((await other.go('/admin/api/session')).status, 401, 'other sessions are signed out');

  // Back to private
  const fresh = await (await admin.go('/admin/api/session')).json();
  assert.equal((await visibility(true, fresh.csrf)).status, 200);
  assert.equal((await fetch(base + '/', { redirect: 'manual' })).status, 302);
  assert.equal(JSON.parse(await readFile(join(folder, 'App_Data/settings.json'), 'utf8')).privateSite, true);

  // Logout
  assert.equal((await admin.go('/admin/logout', { method: 'POST', headers: { 'X-CSRF-TOKEN': fresh.csrf } })).status, 302);
  assert.equal((await admin.go('/admin/api/session')).status, 401);

  // Brute force protection: 5 attempts per address per 15 minutes 
  let blocked;
  for (let i = 0; i < 3; i++) {
    blocked = await new Browser().login('bilaladmin', 'guess');
    if (blocked.status !== 401) break;
  }
  assert.equal(blocked.status, 429);
  assert.match(await blocked.text(), /Too many sign-in attempts/);

  assert.ok((await readdir(join(folder, 'App_Data', 'keys'))).length > 0, 'data protection keys are stored');
  console.log('OK: private mode, visibility switch, public pages, 404, redirects, compression, account setup, sign-in, CSRF, origin check, validation, escaping, saving, conflicts, backups, password change, logout and rate limiting.');
} finally {
  for (const child of children) {
    if (child.exitCode === null && child.signalCode === null) { const closed = once(child, 'close'); child.kill(); await closed; }
  }
  await rm(folder, { recursive: true, force: true, maxRetries: 4, retryDelay: 300 });
}
