// A pretend Windows server for testing the server helper: an IIS configuration, website folders, certificate
// renewals, and small stand-ins for appcmd, netsh and wacs (simple-acme) that change the pretend configuration and
// write down every call. fakeDns() answers which address a domain points to.
import { createServer } from 'node:http';
import { chmodSync, existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const tool = `#!/usr/bin/env node
const { readFileSync, writeFileSync, appendFileSync, mkdirSync } = require('node:fs');
const { basename, dirname, join } = require('node:path');
const here = dirname(__filename), args = process.argv.slice(2), config = join(here, 'applicationHost.config');
appendFileSync(join(here, 'commands.log'), [basename(__filename), ...args].join(' ') + '\\n');
if (args[0] === 'delete' && args[1] === 'site' && !args[2].includes('stubborn')) {
  const name = args[2].replace(/[.*+?^\${}()|[\\]\\\\]/g, '\\\\$&');
  writeFileSync(config, readFileSync(config, 'utf8').replace(new RegExp('<site name="' + name + '"[\\\\s\\\\S]*?</site>\\\\s*'), ''));
}
// Changes the host names of one site. which(attributes) says which site.
function bindings(which, change) {
  writeFileSync(config, readFileSync(config, 'utf8').replace(/<site (name="[^"]*" id="[^"]*")>[\\s\\S]*?<\\/site>/g, (all, head) => which(head) ? change(all) : all));
}
const line = (kind, host) => '<binding protocol="' + kind + '" bindingInformation="*:' + (kind === 'http' ? 80 : 443) + ':' + host + '"' + (kind === 'http' ? '' : ' sslFlags="1"') + ' />';
if (args[0] === 'set' && args[1] === 'site') {
  const [, sign, kind, host] = args[3].match(/^\\/([+-])bindings\\.\\[protocol='(https?)',bindingInformation='\\*:\\d+:([^']+)'\\]$/);
  bindings(head => head.startsWith('name="' + args[2].slice(11) + '"'), site => sign === '+' ? site.replace('</bindings>', line(kind, host) + '</bindings>') : site.replace(line(kind, host), ''));
}
if (basename(__filename) === 'wacs') {
  const value = name => args[args.indexOf('--' + name) + 1], hosts = value('host').split(',');
  if (hosts[0].includes('nocert')) { console.log('Error: unable to validate'); process.exit(1); }
  bindings(head => head.endsWith('id="' + value('siteid') + '"'), site => hosts.reduce((s, host) => s.replace(line('https', host), '').replace('</bindings>', line('https', host) + '</bindings>'), site));
  mkdirSync(join(here, 'renewals', 'acme-v02'), { recursive: true });
  writeFileSync(join(here, 'renewals', 'acme-v02', value('id') + '.renewal.json'), JSON.stringify({ TargetPluginOptions: { IncludeSiteIds: [+value('siteid')], IncludeHosts: hosts } }));
}
console.log(args[0] === 'list' ? '' : 'done');
`;

export const address = '203.0.113.9';

// points: { 'rose.example': ['203.0.113.9'] }, may change while it runs. Answers like dns.google.
export const fakeDns = (points, port) => new Promise(done => {
  const server = createServer((q, r) => {
    const all = points[new URL(q.url, 'http://x').searchParams.get('name')];
    r.end(JSON.stringify({ Status: all ? 0 : 3, Answer: all?.map(data => ({ type: 1, data })) }));
  }).listen(port, '127.0.0.1', () => done(server));
});

// sites: [{ name, folder, web, host, pool, https }], or a function that gets the folder and answers that list. Returns the paths the test needs.
export function fakeServer(root, sites) {
  const at = (...p) => join(root, ...p), put = (path, text) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); };
  const base = at('Sites', 'Old');
  mkdirSync(at('exchange', 'requests'), { recursive: true });
  mkdirSync(at('exchange', 'status'), { recursive: true });
  const entries = (typeof sites === 'function' ? sites(root) : sites).map((s, i) => {
    const folder = s.folder ?? s.name, web = s.path ?? join(base, folder, s.web ?? 'site'), host = s.host ?? `${s.name.toLowerCase()}.example.org`;
    if (!existsSync(join(web, 'index.html'))) { put(join(web, 'index.html'), `<h1>${s.name}</h1>`); put(join(web, 'photos', '1.jpg'), 'x'.repeat(s.size ?? 1000)); }
    if (s.https !== false) put(at('renewals', 'acme-v02', `${s.name}.renewal.json`), JSON.stringify({ Id: s.name, TargetPluginOptions: { CommonName: host, IncludeSiteIds: [i + 1], IncludeHosts: [host] } }));
    return `<site name="${s.name}" id="${i + 1}">
      <application path="/" applicationPool="${s.pool ?? s.name}"><virtualDirectory path="/" physicalPath="${web}" /></application>
      <bindings><binding protocol="http" bindingInformation="*:80:${host}" />${s.https === false ? '' : `<binding protocol="https" bindingInformation="*:443:${host}" sslFlags="1" />`}</bindings>
    </site>`;
  });
  put(at('applicationHost.config'), `<?xml version="1.0" encoding="UTF-8"?>
<configuration><system.applicationHost><sites>${entries.join('\n')}<siteDefaults /><applicationDefaults applicationPool="DefaultAppPool" /></sites></system.applicationHost></configuration>`);
  for (const name of ['appcmd', 'netsh', 'wacs']) { put(at(name), tool); chmodSync(at(name), 0o755); }
  put(at('Sites', 'Backups', 'update-1', 'old.txt'), 'x'.repeat(5000));
  put(at('helper', 'helper.json'), JSON.stringify({
    exchange: at('exchange'), sites: base, protect: ['bilalbaddah.com', 'treasure'], extras: [at('Sites', 'Backups'), at('Sites', 'NotThere')],
    iisConfig: at('applicationHost.config'), appCmd: at('appcmd'), netsh: at('netsh'), renewals: at('renewals'),
    site: 'bilalbaddah.com', address, email: 'test@example.org', wacs: at('wacs'),
  }));
  return {
    exchange: at('exchange'), settings: at('helper', 'helper.json'), base, config: at('applicationHost.config'), backups: at('Sites', 'Backups'), renewals: at('renewals', 'acme-v02'),
    link: (from, to) => symlinkSync(to, from), read: path => readFileSync(path, 'utf8'), commands: () => existsSync(at('commands.log')) ? readFileSync(at('commands.log'), 'utf8') : '',
  };
}
