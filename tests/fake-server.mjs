// A pretend Windows server for testing the delete helper: an IIS configuration, website folders, certificate
// renewals, and small stand-ins for appcmd and netsh that change the pretend configuration and write down every call.
import { chmodSync, existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const tool = `#!/usr/bin/env node
const { readFileSync, writeFileSync, appendFileSync } = require('node:fs');
const { basename, dirname, join } = require('node:path');
const here = dirname(__filename), args = process.argv.slice(2), config = join(here, 'applicationHost.config');
appendFileSync(join(here, 'commands.log'), [basename(__filename), ...args].join(' ') + '\\n');
if (args[0] === 'delete' && args[1] === 'site' && !args[2].includes('stubborn')) {
  const name = args[2].replace(/[.*+?^\${}()|[\\]\\\\]/g, '\\\\$&');
  writeFileSync(config, readFileSync(config, 'utf8').replace(new RegExp('<site name="' + name + '"[\\\\s\\\\S]*?</site>\\\\s*'), ''));
}
console.log(args[0] === 'list' ? '' : 'done');
`;

// sites: [{ name, folder, web, host, pool, https }]. Returns the paths the test needs.
export function fakeServer(root, sites) {
  const at = (...p) => join(root, ...p), put = (path, text) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); };
  const base = at('Sites', 'Old');
  mkdirSync(at('exchange', 'requests'), { recursive: true });
  mkdirSync(at('exchange', 'status'), { recursive: true });
  const entries = sites.map((s, i) => {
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
  for (const name of ['appcmd', 'netsh']) { put(at(name), tool); chmodSync(at(name), 0o755); }
  put(at('Sites', 'Backups', 'update-1', 'old.txt'), 'x'.repeat(5000));
  put(at('helper', 'helper.json'), JSON.stringify({
    exchange: at('exchange'), sites: base, protect: ['bilalbaddah.com', 'treasure'], extras: [at('Sites', 'Backups'), at('Sites', 'NotThere')],
    iisConfig: at('applicationHost.config'), appCmd: at('appcmd'), netsh: at('netsh'), renewals: at('renewals'),
  }));
  return {
    exchange: at('exchange'), settings: at('helper', 'helper.json'), base, config: at('applicationHost.config'), backups: at('Sites', 'Backups'), renewals: at('renewals', 'acme-v02'),
    link: (from, to) => symlinkSync(to, from), read: path => readFileSync(path, 'utf8'), commands: () => existsSync(at('commands.log')) ? readFileSync(at('commands.log'), 'utf8') : '',
  };
}
