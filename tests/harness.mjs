// What all tests need. Everything happens in one temporary folder: a copy of the published site, a pretend GitHub
// that serves zip files, a pretend DNS and a pretend Windows server.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { cp, mkdtemp, rm } from 'node:fs/promises';
import { createServer, request } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { crc32, deflateSync } from 'node:zlib';
import { fakeDns, fakeServer, fakeWeb } from './fake-server.mjs';

export const phone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Instagram 350.0';

// Like GitHub: other files are another commit, and the commit is in the comment of the zip.
const commit = files => Object.entries(files).reduce((hash, [name, body]) => hash.update(name).update(body), createHash('sha1')).digest('hex');
export function zip(files) {
  const parts = [], list = [], comment = Buffer.from(commit(files));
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
export function png(w, h) {
  const chunk = (type, data) => {
    const b = Buffer.concat([Buffer.from(type), data]), out = Buffer.alloc(b.length + 8);
    out.writeUInt32BE(data.length); b.copy(out, 4); out.writeUInt32BE(crc32(b), b.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w); head.writeUInt32BE(h, 4); head.set([8, 2], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(Buffer.alloc((w * 3 + 1) * h))), chunk('IEND', Buffer.alloc(0))]);
}

// test(stage) gets everything it needs. The ports are port (site), port + 1 (GitHub), port + 2 (DNS) and port + 3 (https).
export async function onStage(port, { repos, sites, hosts, settings }, test) {
  const source = resolve(process.argv[2] || 'out'), temp = await mkdtemp(join(tmpdir(), 'webbloom-test-')), folder = join(temp, 'site'), base = `http://127.0.0.1:${port}`;
  const downloads = [], github = createServer((q, r) => {
    const name = q.url.split('/')[2], files = repos[name], tag = files && `"${commit(files)}"`;
    if (files && q.headers['if-none-match'] === tag) { r.writeHead(304, { ETag: tag }); r.end(); return; }
    if (files) downloads.push(name);
    r.writeHead(files ? 200 : 404, { 'Content-Type': 'application/zip', ...files ? { ETag: tag } : {} });
    r.end(files && zip(files));
  }).listen(port + 1, '127.0.0.1');
  const points = {}, dns = await fakeDns(points, port + 2);
  const old = fakeServer(join(temp, 'vps'), sites), web = hosts && await fakeWeb(hosts, port + 3, port, join(temp, 'tls'));

  const env = { ...process.env, ASPNETCORE_ENVIRONMENT: 'Production', DOTNET_NOLOGO: '1', Shops__Download: `http://127.0.0.1:${port + 1}/{owner}/{repo}/zip/HEAD`, Server__Path: old.exchange, WEBBLOOM_DNS: `http://127.0.0.1:${port + 2}/resolve?name={host}`, ...hosts ? { Health__Target: `127.0.0.1:${port + 3}` } : {}, ...settings };
  const children = [];
  function run(args, input, more) {
    const child = spawn('dotnet', ['Portfolio.dll', ...args], { cwd: folder, windowsHide: true, env: { ...env, ...more } });
    children.push(child);
    child.log = '';
    child.stdout.on('data', b => child.log += b);
    child.stderr.on('data', b => child.log += b);
    if (input !== undefined) child.stdin.end(input + '\n');
    return child;
  }
  async function start(more) {
    const child = run(['--urls', base], undefined, more);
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

  // One request, exactly as it is written: any path, any Host, redirects are not followed. Answers a normal Response.
  // "from" is the address of the visitor, for example 127.0.0.5.
  const send = (path, { method = 'GET', headers = {}, body, from } = {}) => new Promise((ok, fail) => {
    const data = body === undefined ? undefined : typeof body === 'object' && !Buffer.isBuffer(body) ? String(body) : body;
    // Something big is sent when the server asks for it. Otherwise its answer "too big" can get lost while the rest is still on its way.
    const size = Buffer.byteLength(data ?? ''), big = size > 1e6;
    const q = request({ host: '127.0.0.1', port, path, method, localAddress: from, headers: { ...headers, ...data === undefined ? {} : { 'Content-Length': size }, ...big ? { Expect: '100-continue' } : {} } }, r => {
      const parts = [], all = new Headers();
      for (let i = 0; i < r.rawHeaders.length; i += 2) all.append(r.rawHeaders[i], r.rawHeaders[i + 1]);
      r.on('error', fail).on('data', b => parts.push(b)).on('end', () => ok(new Response([204, 304].includes(r.statusCode) ? null : Buffer.concat(parts), { status: r.statusCode, headers: all }))).on('close', () => big && q.destroy());
    });
    q.on('error', fail).on('continue', () => q.end(data));
    if (big) q.flushHeaders(); else q.end(data);
  });
  const open = (path, headers = {}, init = {}) => send(path, { ...init, headers: { 'User-Agent': phone, ...headers } });

  // A small browser: keeps cookies, stays on one host.
  class Browser {
    jar = new Map();
    constructor(host, from) { Object.assign(this, { host, from }); }
    async go(path, init = {}) {
      const r = await send(path, { from: this.from, ...init, headers: { 'User-Agent': phone, ...this.host ? { Host: this.host } : {}, ...init.headers, Cookie: [...this.jar].map(([k, v]) => `${k}=${v}`).join('; ') } });
      for (const c of r.headers.getSetCookie()) {
        const [pair] = c.split(';'), i = pair.indexOf('='), value = pair.slice(i + 1);
        if (value) this.jar.set(pair.slice(0, i), value); else this.jar.delete(pair.slice(0, i));
      }
      return r;
    }
    async renew() { return Object.assign(this, await this.get('/session')); }
    async fill(page, fields) {
      const csrf = (await (await this.go(page)).text()).match(/name="csrf" value="([^"]+)"/)?.[1];
      assert.ok(csrf, 'the sign-in form has a token');
      const r = await this.go(page, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ csrf, ...fields }) });
      if (r.status === 303 && this.jar.has('bb_admin')) await this.renew();
      return r;
    }
    login(username, password, next = '') { return this.fill('/admin/login', { username, password, next }); }
    code(code, more) { return this.fill('/admin/login/code', { code, ...more }); }
    async leave() { await this.renew(); return this.go('/admin/logout', { method: 'POST', headers: { 'X-CSRF-TOKEN': this.csrf } }); }
    async post(path, body, headers = {}) {
      const r = await this.go('/admin/api' + path, { method: 'POST', body: Buffer.isBuffer(body) ? body : JSON.stringify(body), headers: { 'Content-Type': 'application/json', 'X-CSRF-TOKEN': this.csrf, ...headers } });
      return { status: r.status, ...await r.json().catch(() => ({})) };
    }
    async get(path) { return (await this.go('/admin/api' + path)).json(); }
    news() { return this.add('', { all: true }); }
    async add(repo, more) {
      const first = await this.post('/import', { repo, ...more });
      if (first.status !== 200) return first;
      for (;;) { const job = await this.get('/import'); if (!job.running) return job; await new Promise(r => setTimeout(r, 50)); }
    }
  }

  const late = setTimeout(() => {
    console.error('The test takes too long and is stopped.');
    for (const child of children) child.kill();
    process.exit(1);
  }, 150e3);
  try {
    await cp(source, folder, { recursive: true });
    await test({ base, temp, folder, points, old, downloads, run, start, stop, helper, send, open, Browser });
  } finally {
    clearTimeout(late);
    for (const server of [github, dns, web]) { server?.close(); server?.closeAllConnections(); }
    for (const child of children) if (child.exitCode === null && child.signalCode === null) await stop(child);
    await rm(temp, { recursive: true, force: true, maxRetries: 4, retryDelay: 300 });
  }
}
