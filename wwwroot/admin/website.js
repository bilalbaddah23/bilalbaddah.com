// The two parts of the editor that work at once, without the Save button: the orders, and everything around the website
// (demo or real, pause, own domain, the client's sign-in, backups, earlier versions).
import { $, h, some, when, photo, session, start, api, toast, attempt, ask, copy, signOut, money } from './common.js';
import { makeReal } from './real.js';

// ---- Orders ----
// Lebanese numbers are written without the country code.
const international = phone => { const d = phone.replace(/\D/g, '').replace(/^00/, ''); return d.startsWith('961') || d.length > 9 ? d : '961' + d.replace(/^0/, ''); };
export async function ordersTab(box, { site, slug, reload }) {
  let list = await api(`/site/${slug}/orders`);
  const line = (o, l) => h`<li>${l.photo ? h`<img src="${photo(site.base, l.photo, site.version)}" alt="" loading="lazy">` : h`<i></i>`}<span><b>${l.count} × ${l.name}</b><small>${[l.size && `Size ${l.size}`, l.color, l.demo && 'demo price'].filter(Boolean).join(', ')}</small></span><span>${l.price == null ? 'Ask' : money(l.price * l.count, o.currency)}</span></li>`;
  const card = o => h`<li class="card order ${o.done ? 'done' : ''}" data-code="${o.code}"><div class="order-top"><div><b>${o.name ?? 'Order'}</b> <span class="hint">${o.code}, ${when(o.at)}</span>${o.test ? h` <em class="mark">Your own test</em>` : ''}</div><strong>${o.total ? money(o.total, o.currency) : 'Ask for the price'}</strong></div>
    <ul class="order-lines">${o.lines.map(l => line(o, l))}</ul>
    ${o.delivery != null || o.phone || o.area || o.note ? h`<p>${[o.phone, o.area, o.delivery == null ? '' : o.delivery ? `delivery ${money(o.delivery, o.currency)}` : 'free delivery'].filter(Boolean).join(', ')}${o.note ? h`<br>“${o.note}”` : ''}</p>` : ''}
    <div class="row"><button type="button" class="btn ${o.done ? '' : 'main'}" data-done>${o.done ? 'Not done yet' : 'Done'}</button>${o.phone ? h`<a class="btn" href="https://wa.me/${international(o.phone)}" target="_blank" rel="noopener">WhatsApp</a><a class="btn" href="tel:${o.phone.replace(/[^\d+]/g, '')}">Call</a>` : ''}<button type="button" class="btn red-line" data-remove>Delete</button></div></li>`;
  const draw = () => {
    const open = list.filter(o => !o.done), done = list.filter(o => o.done);
    box.innerHTML = h`<h1>Orders</h1><p class="hint">Customers send their order on ${site.shop.whatsapp ? 'WhatsApp' : 'Instagram'}. A copy arrives here, also when they forget to press Send there.</p>
      ${list.length ? h`<ul class="orders">${open.map(card)}</ul>${open.length ? '' : h`<p class="good">Everything is done.</p>`}${done.length ? h`<details><summary>${some(done.length, 'finished order')}</summary><ul class="orders">${done.map(card)}</ul></details>` : ''}` : h`<div class="empty"><p>No orders yet.</p></div>`}`;
  };
  draw();
  box.addEventListener('error', e => { if (e.target.tagName === 'IMG') e.target.style.visibility = 'hidden'; }, true);
  box.addEventListener('click', e => attempt(async () => {
    const button = e.target.closest('button'), order = list.find(o => o.code === button?.closest('[data-code]')?.dataset.code);
    if (!order) return;
    if ('done' in button.dataset) { await api(`/site/${slug}/orders`, { code: order.code, done: !order.done }); order.done = !order.done; }
    else {
      if (!await ask('Delete this order?', `Order ${order.code}${order.name ? ` from ${order.name}` : ''} is deleted for ever.`, [['yes', 'Delete', 'red']])) return;
      await api(`/site/${slug}/orders`, { code: order.code, delete: true });
      list = list.filter(o => o !== order);
    }
    draw();
    await reload();
  }));
}

// ---- Everything around the website ----
const icon = { yes: h`<i class="ok">✓</i>`, no: h`<i class="not">…</i>` };
export async function websiteTab(box, about) {
  const { slug } = about, manage = `/manage/${slug}`;
  let domain, versions = [], backups = [], password = null, timer;
  const alive = () => box.isConnected;
  const invitation = s => `Hi! You can now change your website yourself: products, prices, photos and texts.\n\nSign in here: ${s.link === `https://${s.owner.domain}` ? s.link : location.origin}/admin\nUsername: ${password.username}\nPassword: ${password.password}\n\nPlease keep the password private.`;

  const parts = {
    editable: s => h`<section class="card"><h2>Make it editable</h2><p>This website was made with ready pages, so its texts and photos can’t be changed here yet. One click puts its products, photos and contacts into the WebBloom design. Then you can change everything.</p><p class="hint">The website gets a new design. The old one is kept, and you can go back to it.</p><button type="button" class="btn main" data-act="editable">Make it editable</button></section>`,
    check: s => s.owner.warnings.length ? h`<section class="card"><h2>To check</h2><ul class="dots">${s.owner.warnings.map(w => h`<li>${w}</li>`)}</ul></section>` : '',
    link: s => h`<section class="card"><h2>Link</h2><p class="address"><a href="${s.link}" target="_blank">${s.link.replace(/^https?:\/\//, '')}</a></p><div class="row"><button type="button" class="btn" data-copy="${s.link}">Copy link</button></div>
      <p class="hint">Visits: ${s.visits.today} today, ${s.visits.week} in 7 days, ${s.visits.month} in 30 days. Your own visits don’t count.</p></section>`,
    real: () => h`<section class="card"><h2>Real website</h2><p>For a client who said yes. Nothing on it says demo any more, and Google can find it. Then it can have its own domain, a sign-in for the client and a backup every day.</p><button type="button" class="btn main" data-act="real">Make it a real website</button></section>`,
    demo: () => h`<section class="card"><h2>Back to a demo</h2><p>The website stays online, but it says demo again and Google doesn’t show it. No more backups are made.</p><button type="button" class="btn" data-act="demo">Make it a demo again</button></section>`,
    pause: s => h`<section class="card"><h2>${s.paused ? 'Paused' : 'Pause'}</h2><p>${s.paused ? 'Visitors see “We’ll be back soon” and the contact buttons.' : 'Visitors see “We’ll be back soon” until you switch the website on again. Nothing is deleted.'}</p><button type="button" class="btn ${s.paused ? 'main' : ''}" data-act="pause">${s.paused ? 'Switch the website on' : 'Pause the website'}</button></section>`,
    domain: s => h`<section class="card" id="domain"><h2>Own domain</h2>${!domain ? h`<p class="busy">Checking…</p>` : domain.helper === 'missing' ? h`<p class="note">Your server needs an update for this. Run the install script on the server once, wait a minute and open this page again.</p>`
      : domain.connected ? h`<p class="good">https://${domain.domain} works.</p>${domain.www ? '' : h`<p class="hint">The address with www is not connected.${domain.records?.[1].ok ? '' : ' Add its record at the domain company, then press the button.'}</p><button type="button" class="btn" data-act="connect" ${domain.busy ? h`disabled` : ''}>Connect www too</button>`}<div class="row"><button type="button" class="btn red-line" data-act="disconnect" ${domain.busy ? h`disabled` : ''}>Remove the domain</button></div>`
      : !domain.domain ? h`<form id="own"><label for="own-name">Buy the domain first, for example at Namecheap or GoDaddy. Then write it here.</label><div class="row one"><input id="own-name" name="domain" placeholder="${s.owner.idea ?? slug.replaceAll('-', '') + '.com'}" autocomplete="off" autocapitalize="none" spellcheck="false" required maxlength="120"><button class="btn main">Next</button></div></form>`
      : h`<p><b>${domain.domain}</b> <button type="button" class="link" data-act="forget" ${domain.busy ? h`disabled` : ''}>Use another one</button></p>
        <p>1. Open the DNS page at the company where you bought it. Delete the A records that are there, and add these two:</p>
        <table><thead><tr><th>Type</th><th>Name</th><th>Value</th><th></th></tr></thead><tbody>${(domain.records ?? [{ name: '@' }, { name: 'www' }]).map(r => h`<tr><td>A</td><td>${r.name}</td><td>${domain.address}</td><td>${r.ok ? icon.yes : icon.no}</td></tr>`)}</tbody></table>
        <p class="hint">${!domain.records ? 'Checking…' : domain.records[0].ok ? `Found. ${domain.domain} points to your server.` : domain.records[0].found.length ? `${domain.domain} still points to ${domain.records[0].found.join(', ')}. A change can take an hour.` : `${domain.domain} doesn’t point anywhere yet. A change can take an hour.`} ${domain.records?.[0].ok ? '' : h`<button type="button" class="link" data-act="look">Check again</button>`}</p>
        <p>2. Connect it. The website gets a free security certificate, which takes about two minutes.</p>
        ${domain.problem ? h`<p class="bad">${domain.problem}</p>` : ''}${domain.busy ? h`<p class="busy">The server is working on it…</p>` : ''}${domain.helper === 'asleep' ? h`<p class="note">The helper on your server is not running. Run the install script again to repair it.</p>` : ''}
        <button type="button" class="btn main" data-act="connect" ${domain.busy || !domain.records?.[0].ok ? h`disabled` : ''}>Connect ${domain.domain}</button>`}</section>`,
    login: s => h`<section class="card" id="login"><h2>Sign-in for the client</h2>${password ? h`<p class="good">Copy this now. The password is shown only once.</p><pre>${invitation(s)}</pre><div class="row"><button type="button" class="btn main" data-copy="${invitation(s)}">Copy the message</button></div>`
      : s.owner.login ? h`<p>The client can sign in as <b>${s.owner.login}</b> and change only this website.</p><div class="row"><button type="button" class="btn" data-act="new-password">New password</button><button type="button" class="btn red-line" data-act="no-login">Remove</button></div>`
      : h`<form id="new-login"><label for="login-name">Give the client their own username. They can change this website, and see nothing else.</label><div class="row one"><input id="login-name" name="username" value="${slug.slice(0, 60)}" autocomplete="off" autocapitalize="none" spellcheck="false" required minlength="3" maxlength="60"><button class="btn main">Create</button></div></form>`}
      <a class="btn" href="/admin/edit/${slug}?client" target="_blank">See what the client sees</a></section>`,
    versions: s => h`<section class="card"><h2>Earlier versions</h2>${versions.length ? h`<p class="hint">Open one to look at it. It only goes online when you press Save.</p><ul class="versions">${versions.map(v => h`<li><span>${when(v.at)}</span><button type="button" class="link" data-version="${v.id}">Open</button></li>`)}</ul>` : h`<p class="hint">Every time you save, the version from before is kept here.</p>`}</section>`,
    other: s => s.owner.other ? h`<section class="card"><h2>The other version</h2><p>There is a second version of the whole website, from before the last big change.</p><button type="button" class="btn" data-act="swap">Switch to it</button></section>` : '',
    backups: () => h`<section class="card" id="backups"><h2>Backups</h2><p>Every day a copy of the whole website is kept on your server, with its photos and orders. Each one stays for 30 days.</p>
      ${backups.length ? h`<ul class="versions">${backups.map(b => h`<li><span>${when(b.at)}</span><button type="button" class="link" data-bring="${b.id}">Bring back</button></li>`)}</ul>` : h`<p class="hint">The first one is made in a minute.</p>`}
      <div class="row"><button type="button" class="btn" data-act="backup">Back up now</button><a class="btn" href="/admin/api${manage}/copy" download>Download a copy</a></div></section>`,
    copy: () => h`<section class="card"><h2>Copy</h2><p>The whole website with all its photos, to keep on your computer.</p><a class="btn" href="/admin/api${manage}/copy" download>Download</a></section>`,
    account: () => h`<section class="card" ${about.asClient ? h`inert` : ''}><h2>Your password</h2><form id="own-password"><input type="text" name="username" autocomplete="username" value="${session.user}" hidden><label>Current password<input name="current" type="password" autocomplete="current-password" required maxlength="256"></label><label>New password<input name="next" type="password" autocomplete="new-password" required minlength="10" maxlength="256"></label><div class="row"><button class="btn main">Change password</button><button type="button" class="btn" data-act="leave">Sign out</button></div></form></section>`,
  };
  const draw = () => {
    const s = about.site, list = !s.owner ? ['link', 'versions', 'account'] : s.real ? ['check', 'link', 'domain', 'login', 'backups', 'pause', 'versions', 'other', 'demo']
      : [s.kind === 'pages' ? 'editable' : 'check', 'link', 'real', ...(s.owner.login ? ['login'] : []), 'pause', ...(s.kind === 'pages' ? [] : ['versions']), 'other', 'copy'];
    box.innerHTML = h`<h1>Website</h1>${list.map(key => parts[key](s))}`;
  };
  async function look(check = true) {
    clearTimeout(timer);
    if (!about.site.owner || !about.site.real) return;
    let next;
    try { next = await api(`${manage}/domain?check=${check}`); }
    catch (e) {
      // Windows starts the website again when it gets a new domain, so for a moment there can be no answer.
      if (!e.away || !domain?.busy || !alive()) throw e;
      wait();
      return;
    }
    // While the server is working the records are not looked up again and again.
    const before = domain;
    domain = { ...next, records: next.records ?? before?.records };
    if (!alive()) return;
    if (domain.connected && before && !before.connected) await done(`https://${domain.domain} works.`); else drawDomain();
    if (domain.busy) wait();
  }
  function wait() { clearTimeout(timer); timer = setTimeout(() => attempt(() => look(false)), 4000); }
  // Only this part, so nothing moves while someone is writing in another one.
  function drawDomain() { const part = $('#domain', box); if (part && !part.contains(document.activeElement?.closest('input'))) part.outerHTML = String(parts.domain(about.site)); }
  // The list on the dashboard and the pill at the top follow every change.
  async function done(text) { await about.reload(); if (!alive()) return; draw(); if (text) toast(text); }

  // These change the website itself, so what is not saved yet would be lost.
  const saved = () => { if (about.dirty) throw Error('Save your changes first.'); };
  async function login(username) {
    password = await api(`${manage}/login`, { username });
    await done();
  }
  const acts = {
    async editable() { await api(`${manage}/editable`, {}); about.restart(); },
    async real() { saved(); if (await makeReal(slug)) about.restart(); },
    async demo() { if (!await ask('Make it a demo again?', 'It says demo again, and Google doesn’t show it. The backups stay for 90 days.', [['yes', 'Make it a demo', 'main']])) return; await api(manage, { real: false }); await done('This is a demo again.'); },
    async backup() { backups = await api(`${manage}/backups`, {}); draw(); toast('The backup is ready.'); },
    async pause() { const paused = !about.site.paused; await api(manage, { paused }); await done(paused ? 'The website is paused.' : 'The website is on again.'); },
    look: () => { domain.records = null; drawDomain(); return look(); },
    async connect() { domain = { ...await api(`${manage}/domain`, { connect: true }), busy: true }; drawDomain(); wait(); },
    async disconnect() {
      if (!await ask(`Remove ${domain.domain}?`, 'The website stays online at its bilalbaddah.com address. The domain itself still belongs to its owner.', [['yes', 'Remove', 'red']])) return;
      domain = await api(`${manage}/domain`, { remove: true });
      await done('The domain is removed.');
    },
    async forget() { domain = await api(`${manage}/domain`, { remove: true }); await done(); },
    async 'new-password'() { if (await ask('Make a new password?', 'The old password stops working at once.', [['yes', 'New password', 'main']])) await login(about.site.owner.login); },
    async 'no-login'() { if (!await ask('Remove this sign-in?', 'The client can’t change the website any more. The website itself stays online.', [['yes', 'Remove', 'red']])) return; await api(`${manage}/login`, { remove: true }); await done('The sign-in is removed.'); },
    async swap() { saved(); if (!await ask('Switch to the other version?', 'The version that is online now is kept, so you can switch back.', [['yes', 'Switch', 'main']])) return; await api(`${manage}/swap`, {}); about.restart(); },
    leave: signOut,
  };
  box.addEventListener('click', e => attempt(async () => {
    const button = e.target.closest('button'), d = button?.dataset ?? {};
    if (d.copy) { await copy(d.copy); toast('Copied'); }
    else if (d.version) {
      if (about.dirty && !await ask('Open this version?', 'You have changes that are not saved. They are lost when you open another version.', [['yes', 'Open it', 'main']])) return;
      about.open(await api(`/site/${slug}/versions/${d.version}`));
      toast('This is the earlier version. Press Save to put it online.');
    }
    else if (d.bring) {
      saved();
      if (!await ask(`Bring back the backup of ${when(backups.find(b => b.id === d.bring).at)}?`, 'The products, photos and texts become what they were then. New orders stay. The website of now is kept too, so you can switch back.', [['yes', 'Bring it back', 'main']])) return;
      await api(`${manage}/backups/${d.bring}`, {});
      about.restart();
    }
    else if (d.act) { button.disabled = true; try { await acts[d.act](); } finally { button.disabled = false; } }
  }));
  box.addEventListener('submit', e => {
    e.preventDefault();
    const form = e.target, data = Object.fromEntries(new FormData(form));
    attempt(async () => {
      if (form.id === 'own') { domain = await api(`${manage}/domain`, { domain: data.domain }); await done(); }
      if (form.id === 'new-login') await login(data.username);
      if (form.id === 'own-password') { await api('/password', { current: data.current, next: data.next }); await start(); form.reset(); toast('Password changed'); }
    });
  });

  draw();
  const real = about.site.owner && about.site.real;
  [versions, backups, domain] = await Promise.all([about.site.kind === 'data' ? api(`/site/${slug}/versions`) : [], real ? api(`${manage}/backups`) : [], real ? api(`${manage}/domain`) : undefined]);
  if (!alive()) return;
  draw();
  // A link like #website/domain goes to that part.
  if (about.place) document.getElementById(about.place)?.scrollIntoView();
  await look();
}
