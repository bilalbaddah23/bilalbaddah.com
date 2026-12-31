// The websites of clients: the page Real websites, and the way from a demo to a real website.
import { $, h, some, date, when, photo, api, toast, attempt, ask, dialog, money } from './common.js';

// ---- Making a website real ----
// Answers false when you changed your mind.
export async function makeReal(slug) {
  let site = await api(`/site/${slug}`);
  const title = `Make ${site.name} a real website?`;
  if (site.kind === 'pages') {
    if (!await ask(title, 'It was made with ready pages. First it gets the WebBloom design, so everything on it can be changed. Look at it before you show it to the client.', [['yes', 'Continue', 'main']])) return false;
    await api(`/manage/${slug}/editable`, {});
    site = await api(`/site/${slug}`);
  }
  const demo = site.shop.products.filter(p => p.price_is_demo), one = demo.length === 1;
  const prices = demo.length
    ? await ask(title, `A real website can’t show an example as a price. ${one ? 'This price was' : `These ${demo.length} prices were`} only an example until now. ${one ? 'Is it' : 'Are they'} right?`, [['right', one ? 'Yes, it is right' : 'Yes, all are right', 'main'], ['remove', one ? 'No, remove it' : 'No, remove them', '']], { names: demo.map(p => `${p.name || p.name_ar}: ${money(p.price, site.shop.currency)}`) })
    : await ask(title, 'It moves to the page Real websites. Nothing on it says demo any more, and Google can find it.', [['yes', 'Make it real', 'main']]);
  if (!prices) return false;
  await api(`/manage/${slug}`, { real: true, prices });
  return true;
}

// A website without a demo from GitHub, for someone who comes to you directly.
export function newWebsite(real) {
  const box = dialog(h`<h2>${real ? 'New real website' : 'New demo'}</h2><label>Name of the shop<input name="name" required maxlength="60" autocomplete="off" autofocus></label>
    <label>Address<span class="prefix"><i>${location.host}/</i><input name="slug" required maxlength="60" pattern="[a-z0-9]+(-[a-z0-9]+)*" title="Small letters, numbers and dashes" autocomplete="off" autocapitalize="none" spellcheck="false"></span></label>
    ${real ? h`<p class="hint">The client’s own domain comes later.</p>` : ''}
    <fieldset><legend>Look</legend>${[['clean', 'Clean', 'boutiques, bags, jewellery'], ['soft', 'Soft', 'kids, gifts, handmade'], ['bold', 'Bold', 'streetwear, shoes, men']].map(([key, name, about], i) => h`<label class="radio"><input type="radio" name="look" value="${key}" ${i ? '' : h`checked`}><span><b>${name}</b> ${about}</span></label>`)}</fieldset>
    <p class="bad" hidden></p><div class="row"><button class="btn main">Make the website</button><button type="button" class="btn" data-shut>Cancel</button></div>`);
  const form = $('form', box), { name, slug } = form.elements;
  let typed = false;
  slug.addEventListener('input', () => { typed = true; });
  name.addEventListener('input', () => { if (!typed) slug.value = name.value.normalize('NFD').toLowerCase().replace(/[\u0300-\u036f'’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''); });
  $('[data-shut]', box).onclick = () => box.close();
  form.addEventListener('submit', async e => {
    e.preventDefault();
    e.stopPropagation();
    try {
      const data = Object.fromEntries(new FormData(form));
      await api('/new', { ...data, real });
      location.href = `/admin/edit/${data.slug}`;
    } catch (x) { const p = $('.bad', box); p.hidden = false; p.textContent = x.message; }
  });
}

// "New real website": which demo does the client want? The shops that said something come first.
const order = ['paid', 'interested', 'replied', 'sent', 'new', 'no'];
function chooseDemo(demos, statuses) {
  const list = [...demos].sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status) || a.name.localeCompare(b.name));
  const box = dialog(h`<h2>New real website</h2><p>Which demo does the client want?</p>${list.length > 5 ? h`<input type="search" placeholder="Search a demo" aria-label="Search a demo">` : ''}
    <div class="pick">${list.map(s => h`<button value="${s.slug}">${s.photo ? h`<img src="${photo(`/${s.slug}/`, s.photo, s.version)}" alt="" loading="lazy">` : h`<i></i>`}<span><b>${s.name}</b><small>${[s.city, s.products && some(s.products, 'product')].filter(Boolean).join(', ') || s.slug}</small></span><em class="mark">${statuses[s.status]}</em></button>`)}</div>
    <p class="hint">No demo for this client? <button class="link" value="*">Start with an empty website</button></p><div class="row"><button class="btn" value="">Cancel</button></div>`);
  $('input', box)?.addEventListener('input', e => { const words = e.target.value.trim().toLowerCase(); box.querySelectorAll('.pick button').forEach((b, i) => { b.hidden = !`${list[i].name} ${list[i].slug} ${list[i].instagram ?? ''}`.toLowerCase().includes(words); }); });
  $('input', box)?.addEventListener('keydown', e => { if (e.key === 'Enter') e.preventDefault(); });
  return new Promise(done => box.addEventListener('close', () => done(box.returnValue)));
}

// ---- The page ----
const address = s => s.connected ? `https://${s.domain}` : `${location.origin}/${s.slug}`;
const edit = (s, place = '') => `/admin/edit/${s.slug}${place}`;
const midnight = day => new Date(`${day}T00:00`);
function payment(s) {
  if (!s.due) return '';
  const left = Math.round((midnight(s.due) - new Date(new Date().toDateString())) / 864e5);
  return left < 0 ? h`<em class="mark new">Payment was due on ${date(midnight(s.due))}</em>` : left <= 14 ? h`<em class="mark paused">Payment ${left ? `on ${date(midnight(s.due))}` : 'today'}</em>` : '';
}
const line = (name, value, link, text) => h`<div><dt>${name}</dt><dd>${value}</dd>${link ? h`<a class="link" href="${link}">${text}</a>` : ''}</div>`;
const card = s => h`<li class="card client" data-slug="${s.slug}">
  <div class="client-top"><a class="photo" href="${address(s)}/" target="_blank" tabindex="-1" aria-hidden="true">${s.photo ? h`<img src="${photo(`/${s.slug}/`, s.photo, s.version)}" alt="" loading="lazy">` : ''}</a>
    <div><h2>${s.name}</h2><p><a class="link" href="${address(s)}/" target="_blank">${address(s).replace(/^https?:\/\//, '')}</a></p><p>${s.paused ? h`<em class="mark paused">Paused</em> ` : ''}${payment(s)}</p></div></div>
  ${s.broken ? h`<p class="bad">The files of this website are gone, so nobody can open it.</p>${s.backup ? h`<button type="button" class="btn main" data-repair>Bring back the backup of ${when(s.backup)}</button>` : ''}` : ''}
  <div class="row"><a class="btn main" href="${edit(s)}">Edit website</a><a class="btn" href="${edit(s, '#orders')}">Orders${s.waiting ? h` <b class="count">${s.waiting} new</b>` : ''}</a></div>
  <dl>${line('Own domain', s.connected ? h`<span class="good">${s.domain} works</span>` : s.domain ? `${s.domain}, not connected yet` : 'Not yet', edit(s, '#website/domain'), s.connected ? 'Open' : 'Connect')}
    ${line('Client’s sign-in', s.login ?? 'Not yet', edit(s, '#website/login'), s.login ? 'Open' : 'Make one')}
    ${line('Last backup', s.backup ? when(s.backup) : 'Comes in a minute', edit(s, '#website/backups'), 'Open')}
    ${line('Visits', `${s.week.toLocaleString('en')} in 7 days`)}
    ${s.whatsApp || s.instagram ? h`<div><dt>Contact</dt><dd>${s.whatsApp ? h`<a class="link" href="https://wa.me/${s.whatsApp}" target="_blank" rel="noopener">WhatsApp</a>` : ''}${s.whatsApp && s.instagram ? ', ' : ''}${s.instagram ? h`<a class="link" href="https://www.instagram.com/${s.instagram}/" target="_blank" rel="noopener">Instagram</a>` : ''}</dd></div>` : ''}
    <div><dt><label for="due-${s.slug}">Next payment</label></dt><dd><input type="date" id="due-${s.slug}" data-due value="${s.due ?? ''}"></dd></div></dl>
  <label>Notes<textarea data-notes rows="2" maxlength="4000" placeholder="For example: 120 dollars a year, wants to add shoes in March">${s.notes ?? ''}</textarea></label>
  <div class="row"><button type="button" class="btn" data-pause>${s.paused ? 'Switch the website on' : 'Pause'}</button><button type="button" class="btn red-line" data-delete>Delete</button></div></li>`;

// "about" holds the list of all shops, the deleted websites and what can be done with them.
export function realPage(box, about) {
  let words = '';
  const find = slug => about.shops.find(s => s.slug === slug);
  function draw() {
    const clients = about.shops.filter(s => s.real).sort((a, b) => a.name.localeCompare(b.name)), list = clients.filter(s => !words || `${s.name} ${s.slug} ${s.domain ?? ''} ${s.notes ?? ''}`.toLowerCase().includes(words));
    $('#clients', box).innerHTML = clients.length ? h`${list.length ? h`<ul class="clients">${list.map(card)}</ul>` : h`<p class="empty">No website matches.</p>`}`
      : h`<div class="empty start"><h2>No real websites yet</h2><p>When a shop says yes, press “New real website” and choose its demo. It moves to this page, and then you can:</p><ol><li>Connect the client’s own domain.</li><li>Give the client a sign-in, to change products and see orders.</li><li>Note the day of the next payment.</li></ol><p>A backup of it is made every day by itself.</p></div>`;
    $('#kept', box).innerHTML = h`${about.deleted.length ? h`<section class="card"><h2>Deleted</h2><ul class="deleted">${about.deleted.map(d => h`<li data-key="${d.key}"><span><b>${d.name}</b><small>Last backup ${when(d.at)}. Kept until ${date(new Date(d.until), true)}.</small></span><button type="button" class="btn" data-back>Bring back</button><button type="button" class="link" data-forget>Delete for ever</button></li>`)}</ul></section>` : ''}
      ${clients.length ? h`<p class="hint">Every website on this page is saved on your server once a day. Now and then, keep a copy on your own computer too: <a class="link" href="/admin/api/copy" download>Download all</a></p>` : ''}`;
  }
  async function again(text) { await about.reload(); draw(); if (text) toast(text); }

  box.innerHTML = h`${about.shops.filter(s => s.real).length > 6 ? h`<div class="tools"><input type="search" placeholder="Search a website" aria-label="Search a website"></div>` : ''}<div id="clients"></div><div id="kept"></div>`;
  draw();
  box.addEventListener('click', e => attempt(async () => {
    const button = e.target.closest('button'), d = button?.dataset ?? {}, s = find(button?.closest('[data-slug]')?.dataset.slug), key = button?.closest('[data-key]')?.dataset.key, gone = about.deleted.find(x => x.key === key);
    if (!s && !gone) return;
    button.disabled = true;
    try {
      if ('pause' in d) {
        if (!s.paused && !await ask(`Pause ${s.name}?`, 'Visitors see “We’ll be back soon” until you switch it on again. Nothing is deleted.', [['yes', 'Pause', 'main']])) return;
        await api(`/manage/${s.slug}`, { paused: !s.paused });
        await again(s.paused ? `${s.name} is online again.` : `${s.name} is paused.`);
      }
      else if ('delete' in d) {
        if (!await ask(`Delete ${s.name}?`, `The website goes offline${s.domain ? `, also at ${s.domain}` : ''}${s.login ? ', and the client can’t sign in any more' : ''}. A backup is kept for 90 days, so you can bring it back.`, [['yes', 'Delete', 'red']])) return;
        await api(`/manage/${s.slug}/delete`, {});
        await again(`${s.name} is deleted.`);
      }
      else if ('repair' in d) {
        const [newest] = await api(`/manage/${s.slug}/backups`);
        await api(`/manage/${s.slug}/backups/${newest.id}`, {});
        await again(`${s.name} is back.`);
      }
      else if ('back' in d) {
        await api(`/deleted/${key}`, {});
        await again(`${gone.name} is back.${about.shops.some(x => x.name === gone.name && x.domain && !x.connected) ? ' Now connect its domain again.' : ''}`);
      }
      else if ('forget' in d) {
        if (!await ask(`Delete the backup of ${gone.name}?`, 'After this nobody can bring this website back.', [['yes', 'Delete for ever', 'red']])) return;
        await api(`/deleted/${key}/forget`, {});
        await again('The backup is deleted.');
      }
    } finally { button.disabled = false; }
  }));
  box.addEventListener('change', e => attempt(async () => {
    const s = find(e.target.closest('[data-slug]')?.dataset.slug), d = e.target.dataset;
    if ('due' in d) { await about.change(s.slug, { due: e.target.value }); draw(); toast(e.target.value ? `Next payment: ${date(midnight(e.target.value), true)}` : 'No payment day'); }
    if ('notes' in d) { await about.change(s.slug, { notes: e.target.value }); toast('Note saved'); }
  }));
  box.addEventListener('input', e => { if (e.target.type === 'search') { words = e.target.value.trim().toLowerCase(); draw(); } });
  return {
    draw,
    async create() {
      const demos = about.shops.filter(s => !s.real), slug = demos.length ? await chooseDemo(demos, about.statuses) : '*';
      if (slug === '*') newWebsite(true);
      else if (slug && await makeReal(slug)) await again(`${find(slug).name} is a real website now. Next: its own domain and a sign-in for the client.`);
    },
  };
}
