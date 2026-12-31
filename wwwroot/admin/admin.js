// The WebBloom dashboard: the demos, the real websites of clients, the old websites on the server, and a few settings.
import { $, h, some, date, when, photo, session, start as signIn, api, toast, attempt, ask, dialog, copy, signOut } from './common.js';
import { makeReal, newWebsite, realPage } from './real.js';
import { clockProblem, twoStep } from './two-step.js';

const main = $('main');
const times = n => n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`;
const size = bytes => bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : bytes >= 1e6 ? `${Math.round(bytes / 1e6)} MB` : `${Math.max(1, Math.round(bytes / 1e3))} KB`;
const short = n => n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(n < 1e4 ? 1 : 0)}K` : String(n);

// ---- Demos ----
const statuses = { new: 'New', sent: 'Message sent', replied: 'Replied', interested: 'Interested', paid: 'Said yes', no: 'Said no' };
const standard = `Hi {name} team! I'm Bilal, a full-stack engineer 😊 I came across {name} on Instagram. {personal}, so I made you a website demo:
{link}
Your customers can browse your pieces on their phone and send you their order on {app} in one tap.
This is just a demo link{demo}. The real website would get its own domain (like {domain}) and hosting, and I take care of all of that for you. I can also change anything you want: colours, photos, pages. If you like it, we can talk about the price, and I'll keep it simple and affordable. Have a look and tell me what you think! 🙌`;
const standardAgain = `Hi {name} team! It's Bilal again 😊 Did you have time to look at the website demo I made for you?
{link}
I can change anything you want: colours, photos, pages. If you don't need a website, no problem, just tell me and I'll take the demo down. 🙌`;
let shops = [], deleted = [], problems = [], template = null, templateAgain = null, job = null, filter = 'all', words = '', opened = null, byName = false;
const picked = new Set();
const shop = slug => shops.find(s => s.slug === slug);
const demos = () => shops.filter(s => !s.real);
// A shop that got the message three days ago or earlier and didn't answer. It gets a second message, never a third one.
const quiet = s => s.status === 'sent' && s.sent && !s.again && Date.now() - new Date(s.sent) > 3 * 864e5;

function messageFor(s, again) {
  const fields = {
    name: s.name, link: `${location.origin}/${s.slug}`, app: s.whatsApp ? 'WhatsApp' : 'Instagram', domain: s.idea ?? s.slug.replaceAll('-', '') + '.com',
    personal: s.personal?.replace(/[\s.!,]+$/, '') || 'I loved your collection', demo: s.warnings.some(w => w.includes('demo price')) ? ', and prices marked “demo price” are only examples' : '',
  };
  return (again ? templateAgain ?? standardAgain : template ?? standard).replace(/\{(\w+)\}/g, (all, key) => fields[key] ?? all);
}
const since = s => s.latest.filter(t => new Date(t) > new Date(s.sent));
function seen(s) {
  if (!s.sent || s.status === 'new') return s.visits ? `Opened ${times(s.visits)}, last ${when(s.latest[0])}` : 'Not opened yet';
  const opens = since(s);
  if (opens.length) return `Opened ${opens.length >= 40 ? '40+ times' : times(opens.length)} since your message, last ${when(opens[0])}`;
  // WhatsApp can be opened without sending anything. On the same day that is one click to put right.
  return h`Not opened since your message (${when(s.sent)}).${s.status === 'sent' && Date.now() - new Date(s.sent) < 864e5 ? h` <button class="link" data-unsent>I didn’t send it</button>` : ''}`;
}

async function loadShops() {
  const data = await api('/shops');
  ({ shops, deleted, problems } = data);
  [template, templateAgain] = [data.message, data.again];
  for (const slug of picked) if (!shop(slug) || shop(slug).real) picked.delete(slug);
  const orders = shops.reduce((n, s) => n + (s.real ? s.waiting : 0), 0);
  $('#orders').textContent = orders || '';
}
// Only when something is wrong. The server looks at itself every minute.
function drawWarnings() {
  const box = $('#warnings'), { wrongCodes, wrongPasswords } = session, clock = session.backupCodes != null && clockProblem();
  if (box) box.innerHTML = h`${[...problems, ...clock ? [clock] : []].map(p => h`<p class="notice">${p}</p>`)}${wrongCodes > 4 ? h`<p class="notice">In the last 24 hours, somebody typed your right password and then ${wrongCodes} wrong codes. If that was not you, <a href="#settings">choose a new password</a>.</p>` : ''}${wrongPasswords > 20 ? h`<p class="notice">In the last 24 hours, somebody typed ${wrongPasswords} wrong passwords for your dashboard. ${session.backupCodes != null ? 'They can’t get in without your phone.' : h`<a href="#settings">Turn on the two-step sign-in</a>, then a password alone opens nothing.`}</p>` : ''}${session.weak ? h`<p class="notice">Your password is short, so it is easy to guess. It opens every website here. <a href="#settings">Choose a longer one</a></p>` : ''}`;
}
async function showDemos() {
  main.innerHTML = h`<div class="head"><h1>Demos</h1><button type="button" class="btn" data-new>New demo by hand</button></div><div id="warnings"></div>
    <form id="add" class="add"><h2>Shops from GitHub</h2>
      <div class="row"><button type="button" class="btn main" data-get>Get all new shops</button><button type="button" class="btn" data-by-name aria-expanded="${String(byName)}">Add by name</button></div>
      <div class="row one" ${byName ? '' : h`hidden`}><input id="repo" name="repo" aria-label="Name of the repository" placeholder="webbloom-shops-01" autocomplete="off" autocapitalize="none" spellcheck="false" required maxlength="6000"><button class="btn">Add</button></div>
      <div id="job" role="status"></div></form>
    <div id="tools"></div><ul id="list" class="list"></ul><div id="bulk"></div>`;
  await loadShops();
  if (route() !== 'demos') return;
  drawWarnings(); drawTools(); drawList(); drawJob();
  job = await api('/import').catch(() => null);
  if (job?.running) followJob(); else job = null;
}
const fits = (s, key) => key === 'all' || (key === 'again' ? quiet(s) : s.status === key);
// Who opened the demo is the most likely to answer.
const shown = () => demos().filter(s => fits(s, filter) && (!words || `${s.name} ${s.slug} ${s.instagram ?? ''} ${s.city ?? ''} ${s.repo} ${s.notes ?? ''}`.toLowerCase().includes(words))).sort((a, b) => filter === 'again' ? since(b).length - since(a).length : 0);
function drawTools() {
  const all = demos(), count = key => all.filter(s => fits(s, key)).length, names = { all: 'All', again: 'Write again', ...statuses };
  $('#tools').innerHTML = all.length ? h`<div class="tools"><input type="search" id="search" placeholder="Search a shop" aria-label="Search a shop" value="${words}"><div class="chips">${Object.keys(names).filter(k => k === 'all' || k === filter || count(k)).map(k => h`<button class="chip" data-filter="${k}" aria-pressed="${String(filter === k)}">${names[k]} <b>${count(k)}</b></button>`)}</div></div>
    ${filter === 'again' ? h`<p class="hint">These shops got your message three days ago or earlier and did not answer. Who opened the demo comes first. Nothing is sent by itself.</p>` : ''}` : '';
}
function drawList() {
  const list = shown();
  $('#list').innerHTML = !demos().length ? h`<li class="empty">No demos. When ChatGPT has put a batch on GitHub, press “Get all new shops”.</li>`
    : !list.length ? h`<li class="empty">${filter === 'again' ? 'Nobody is waiting for a second message.' : 'No demo matches.'}${words && shops.some(s => s.real && s.name.toLowerCase().includes(words)) ? h` <a class="link" href="#real">Look at the real websites</a>` : ''}</li>` : h`${list.map(row)}`;
  $('#bulk').innerHTML = picked.size ? h`<div class="bulk"><span>${some(picked.size, 'shop')} selected</span><button class="btn red" data-delete-picked>Delete</button><button class="btn" data-unpick>Cancel</button></div>` : '';
}
const marks = s => [s.paused && h`<em class="mark paused">Paused</em>`, s.waiting && h`<a class="mark new" href="/admin/edit/${s.slug}#orders">${some(s.waiting, 'new order')}</a>`].filter(Boolean);
const row = s => h`<li class="shop" data-slug="${s.slug}">
  <label class="tick"><input type="checkbox" data-pick ${picked.has(s.slug) ? h`checked` : ''} aria-label="Select ${s.name}"></label>
  <a class="photo" href="/${s.slug}/" target="_blank" tabindex="-1" aria-hidden="true">${s.photo ? h`<img src="${photo(`/${s.slug}/`, s.photo, s.version)}" alt="" loading="lazy">` : ''}</a>
  <div class="who"><a class="name" href="/${s.slug}/" target="_blank">${s.name}</a> ${marks(s).map(m => h`${m} `)}
    <p>${[s.city, s.products && some(s.products, 'product'), s.followers && `${short(s.followers)} followers`].filter(Boolean).join(', ') || s.repo || 'No products yet'}</p>
    <p class="${s.latest.length ? 'seen' : ''}" title="Your own visits don't count while you are signed in here">${s.broken ? h`<b class="bad">The files of this shop are missing. Update it from GitHub.</b>` : seen(s)}${s.again && s.status === 'sent' ? ` Written again ${when(s.again)}.` : ''}</p></div>
  <select data-status class="status ${s.status}" aria-label="Status of ${s.name}">${Object.entries(statuses).map(([k, v]) => h`<option value="${k}" ${k === s.status ? h`selected` : ''}>${v}</option>`)}</select>
  <a class="btn edit" href="/admin/edit/${s.slug}">Edit</a>
  <button class="btn" data-write>${quiet(s) ? 'Write again' : 'Message'}</button>
  <button class="btn more" data-more aria-expanded="${String(opened === s.slug)}">${opened === s.slug ? 'Less' : 'More'}</button>
  ${opened === s.slug ? h`<div class="details">
    ${s.warnings.length ? h`<div><h3>To check</h3><ul>${s.warnings.map(w => h`<li>${w}</li>`)}</ul></div>` : ''}
    <label>Notes<textarea data-notes rows="3" maxlength="4000" placeholder="For example: call back on Monday, wants a black version">${s.notes ?? ''}</textarea></label>
    <p class="hint">${s.repo ? `From ${s.repo}, added` : 'Made here'} ${when(s.added)}${new Date(s.updated) - new Date(s.added) > 60000 ? `, updated ${when(s.updated)}` : ''}${s.edited ? `, edited ${when(s.edited)}` : ''}.${s.instagram ? h` <a href="https://www.instagram.com/${s.instagram}/" target="_blank" rel="noopener">@${s.instagram}</a>` : ''}${s.phone || s.whatsApp ? ` ${s.phone ?? '+' + s.whatsApp}` : ''}</p>
    <div class="row"><button class="btn main" data-real>Make it a real website</button>${s.repo ? h`<button class="btn" data-update>Update from GitHub</button>` : ''}<button class="btn red-line" data-delete>Delete</button></div></div>` : ''}</li>`;

async function change(slug, what) {
  const s = shop(slug), before = { ...s };
  Object.assign(s, what, what.status === 'sent' ? { sent: new Date().toISOString(), again: null } : what.status === 'new' ? { sent: null, again: null } : {}, 'again' in what ? { again: what.again ? new Date().toISOString() : null } : {});
  try { await api(`/shops/${slug}`, what); } catch (e) { Object.assign(s, before); throw e; }
}
// Takes back the last message: the second one, or else the first one.
async function unsent(slug) {
  const second = shop(slug).again;
  await change(slug, second ? { again: false } : { status: 'new' });
  drawTools(); drawList();
  toast(second ? `${shop(slug).name}: only the first message was sent` : `${shop(slug).name} is “${statuses.new}” again`);
}
async function toReal(slug) {
  if (!await makeReal(slug)) return;
  location.hash = 'real';
  toast(`${shop(slug).name} is a real website now. Next: its own domain and a sign-in for the client.`);
}
async function remove(slugs) {
  const names = slugs.map(x => shop(x).name), one = slugs.length === 1, own = slugs.map(shop).filter(s => s.edited || !s.repo), git = slugs.length > own.length || own.some(s => s.repo);
  if (!await ask(one ? `Delete ${names[0]}?` : `Delete ${some(slugs.length, 'shop')}?`, `The demo ${one ? 'link stops' : 'links stop'} working.${own.length ? ` What you changed here${one ? '' : ` in ${own.slice(0, 3).map(s => s.name).join(', ')}${own.length > 3 ? ' and others' : ''}`} is deleted for ever.` : ''}${git ? ` The files on GitHub stay, so you can add ${one ? 'it' : 'them'} again.` : ''}`, [['yes', 'Delete', 'red']], { names: one ? [] : names })) return;
  await api('/delete', { slugs });
  picked.clear();
  await loadShops();
  drawTools(); drawList();
  toast(slugs.length === 1 ? `${names[0]} is deleted` : `${some(slugs.length, 'shop')} deleted`);
}

const today = time => time && new Date(time).toDateString() === new Date().toDateString();
function write(s) {
  // After three days without an answer comes the second message. Only the first one can have its own text for a shop.
  const again = quiet(s) || s.status === 'sent' && !!s.again, sent = shops.reduce((n, x) => n + !!today(x.sent) + !!today(x.again), 0);
  const box = dialog(h`<h2>${again ? 'Write again to' : 'Message to'} ${s.name}</h2><textarea rows="${again ? 8 : 13}" aria-label="Message">${again ? messageFor(s, true) : s.message ?? messageFor(s)}</textarea>
    <p class="hint" data-kept ${s.message && !again ? '' : h`hidden`}>This shop has its own text. <button type="button" class="link" data-standard>Use the standard text</button></p>
    <div class="row">${s.whatsApp ? h`<a class="btn main" data-send="wa" target="_blank" rel="noopener">Open WhatsApp</a>` : ''}${s.instagram ? h`<a class="btn ${s.whatsApp ? '' : 'main'}" data-send="ig" target="_blank" rel="noopener" href="https://ig.me/m/${s.instagram}">Copy and open Instagram</a>` : ''}${s.whatsApp || s.instagram ? '' : h`<button type="button" class="btn main" data-send="copy">Copy</button>`}<button class="btn">Close</button></div>
    <p class="hint">${s.instagram ? 'Instagram: the text is copied, so press and hold in the chat and choose Paste. ' : ''}${s.status === 'sent' ? h`First message ${when(s.sent)}${s.again ? `, second ${when(s.again)}` : ''}. ${quiet(s) ? '' : h`<button type="button" class="link" data-unsent>I didn’t send it</button>`}` : s.status === 'new' ? `The status changes to “${statuses.sent}” by itself. You can take that back.` : ''}</p>
    ${sent >= 20 ? h`<p class="notice">You sent ${sent} messages today. WhatsApp can block a number that writes to many new people in one day, so it is better to go on tomorrow.</p>` : sent ? h`<p class="hint">You sent ${some(sent, 'message')} today.</p>` : ''}`);
  const area = $('textarea', box);
  box.addEventListener('click', e => {
    if (e.target.closest('[data-standard]')) { area.value = messageFor(s); e.target.closest('p').hidden = true; return; }
    if (e.target.closest('[data-unsent]')) { box.close(); attempt(() => unsent(s.slug)); return; }
    const how = e.target.closest('[data-send]')?.dataset.send;
    if (!how) return;
    if (how === 'wa') e.target.closest('a').href = `https://wa.me/${s.whatsApp}?text=${encodeURIComponent(area.value)}`;
    else copy(area.value);
    const own = area.value.trim() === messageFor(s).trim() ? '' : area.value;
    attempt(async () => {
      const first = s.status === 'new', second = quiet(s);
      if (!again) { await change(s.slug, { message: own, ...(first ? { status: 'sent' } : {}) }); s.message = own || null; }
      else if (second) await change(s.slug, { again: true });
      drawTools(); drawList();
      toast(first || second ? `${s.name}: ${second ? 'written again' : statuses.sent.toLowerCase()}` : how === 'wa' ? 'WhatsApp opens' : 'Copied', first || second ? { label: 'I didn’t send it', run: () => attempt(() => unsent(s.slug)) } : {});
    });
    if (how !== 'copy') setTimeout(() => box.close(), 300);
  });
  area.setSelectionRange(0, 0);
  area.scrollTop = 0;
}

// Adding or updating shops takes a while on the server; this shows how far it is.
async function start(what) {
  job = await api('/import', what);
  await followJob();
}
async function followJob() {
  for (drawJob(); job?.running; drawJob()) {
    await new Promise(done => setTimeout(done, 700));
    job = await api('/import').catch(() => job);
  }
  await loadShops();
  if (route() === 'demos') { drawTools(); drawList(); }
}
function drawJob() {
  const box = $('#job');
  if (!box) return;
  document.querySelectorAll('#add .btn').forEach(b => { b.disabled = !!job?.running; });
  const names = list => list.map(x => shop(x)?.name ?? x).join(', '), [real, own] = [true, false].map(is => (job?.kept ?? []).filter(x => !!shop(x)?.real === is));
  const done = !job ? '' : [job.added.length && `${some(job.added.length, 'shop')} added`, job.updated.length && `${some(job.updated.length, 'shop')} updated`].filter(Boolean).join(', ');
  box.innerHTML = !job ? h`<p class="hint">${byName ? 'You can write several names, with a space in between.' : 'Finds every new shop that ChatGPT put on GitHub, and updates the ones that changed there.'}</p>` : job.running ? h`<p class="busy">${job.step}…</p>`
    : h`${done || !job.error ? h`<p class="good">${done || 'Nothing new'}.</p>` : ''}${job.error ? h`<p class="bad">${job.error}</p>` : ''}
      ${!done && !job.error && job.next ? h`<p class="hint">${job.next} is not on GitHub yet, or it is not public.</p>` : ''}
      ${real.length ? h`<p>Not updated, because a real website is never changed from GitHub: ${names(real)}.</p>` : ''}
      ${own.length ? h`<p>Not updated, so nothing you changed here is lost: ${names(own)}. To take the version from GitHub anyway, open More next to a shop.</p>` : ''}
      ${job.deleted.length ? h`<p>You deleted ${names(job.deleted)} before, so ${job.deleted.length === 1 ? 'it was' : 'they were'} not added. <button type="button" class="link" data-restore="${job.source}">Add again</button></p>` : ''}
      ${job.problems.length ? h`<p class="bad">Not added:</p><ul>${job.problems.map(p => h`<li>${p}</li>`)}</ul>` : ''}`;
}

// ---- Real websites ----
let real;
async function showReal() {
  real = null;
  main.innerHTML = h`<div class="head"><h1>Real websites</h1><button type="button" class="btn main" data-new-real>New real website</button></div><div id="warnings"></div><div id="real"><p class="hint">Loading…</p></div>`;
  await loadShops();
  if (route() !== 'real') return;
  drawWarnings();
  real = realPage($('#real'), { get shops() { return shops; }, get deleted() { return deleted; }, statuses, change, async reload() { await loadShops(); drawWarnings(); } });
}

// ---- Old websites ----
const folders = { Backups: 'Copies from old updates', WebBloomStaging: 'Old test copies', 'WebBloom-Dashboard': 'The old dashboard program', 'WebBloom-IIS': 'The old program that made websites' };
let old = null, last = '', oldWords = '', timer;
const chosen = new Set();
async function showOld() {
  main.innerHTML = h`<h1>Old websites</h1><div id="old"><p class="hint">Loading…</p></div>`;
  last = '';
  await loadOld();
}
async function loadOld() {
  clearTimeout(timer);
  const data = await api('/old').catch(e => { if (!old) throw e; return old; });
  if (route() !== 'old') return;
  old = data;
  const names = new Set([...old.sites.filter(s => !s.keep), ...old.extras].map(s => s.name));
  for (const name of chosen) if (!names.has(name)) chosen.delete(name);
  // Draw only after a change, so the page doesn't move while you are ticking boxes.
  const text = JSON.stringify(old);
  if (text !== last) { last = text; drawOld(); }
  timer = setTimeout(() => loadOld().catch(() => {}), old.busy || old.waiting ? 2000 : 20000);
}
const matches = s => !oldWords || `${s.name} ${(s.hosts ?? []).join(' ')}`.toLowerCase().includes(oldWords);
function drawOld() {
  const box = $('#old');
  if (!old.ready) { box.innerHTML = h`<p class="empty">Your server doesn't send its list of websites yet. Run the install script on the server once, wait a minute and refresh this page.</p>`; return; }
  const working = old.busy || old.waiting, failed = old.results.filter(r => !r.ok), done = old.results.filter(r => r.ok), total = [...old.sites, ...old.extras].reduce((n, s) => n + s.size, 0);
  box.innerHTML = h`${old.asleep ? h`<p class="notice">The delete helper on your server is not running. Run the install script again to repair it.</p>` : ''}
    ${working ? h`<div class="progress" role="status"><p class="busy">${old.busy ? `Deleting ${old.busy.done + 1} of ${old.busy.total}: ${old.busy.now}` : 'The server starts within a minute…'}</p>${old.busy ? h`<progress max="${old.busy.total}" value="${old.busy.done}"></progress>` : ''}</div>` : ''}
    ${failed.length ? h`<div class="notice"><b>Not deleted completely:</b><ul>${failed.map(r => h`<li>${r.name}: ${r.text}</li>`)}</ul></div>` : ''}
    ${done.length && !working ? h`<p class="good">${some(done.length, 'item')} deleted, last ${when(done[0].at)}.</p>` : ''}
    <p>${some(old.sites.length, 'website')} on your server${old.extras.length ? ` and ${some(old.extras.length, 'other old folder')}` : ''}, ${size(total)}. Tick what you want to delete. Leave the shops that replied to you unticked.</p>
    <div class="tools"><input type="search" id="old-search" placeholder="Search a website" aria-label="Search a website" value="${oldWords}"><button class="btn" data-all>Select all</button><button class="btn" data-none>Select none</button></div>
    <ul class="list">${old.sites.map(site)}</ul>
    ${old.extras.length ? h`<h2>Other old folders</h2><ul class="list">${old.extras.map(site)}</ul>` : ''}<div id="old-bulk"></div>`;
  drawOldBulk();
}
const site = s => h`<li class="site" ${matches(s) ? '' : h`hidden`}><label class="tick"><input type="checkbox" data-old="${s.name}" ${chosen.has(s.name) ? h`checked` : ''} ${s.keep || old.busy || old.waiting ? h`disabled` : ''}><span>${s.name}</span></label>
  <span>${s.hosts ? s.hosts.slice(0, 2).map((x, i) => h`${i ? ', ' : ''}<a href="https://${x}/" target="_blank" rel="noopener">${x}</a>`) : folders[s.name.split(/[\\/]/).pop()] ?? s.what}</span>
  <span>${s.created ? date(new Date(s.created), true) : ''}</span><span>${[s.keep, s.hosts && !s.created ? 'No files' : !s.keep && size(s.size)].filter(Boolean).join('. ')}</span></li>`;
function drawOldBulk() {
  $('#old-bulk').innerHTML = chosen.size && !old.busy && !old.waiting ? h`<div class="bulk"><span>${chosen.size} selected</span><button class="btn red" data-delete-old>Delete ${chosen.size}</button><button class="btn" data-none>Cancel</button></div>` : '';
}
function tickAll(on) {
  for (const s of [...old.sites, ...old.extras]) if (!s.keep && (on ? matches(s) && s.hosts : true)) chosen[on ? 'add' : 'delete'](s.name);
  document.querySelectorAll('[data-old]').forEach(el => { el.checked = chosen.has(el.dataset.old); });
  drawOldBulk();
}
async function deleteOld() {
  const names = [...chosen], sites = names.filter(n => old.sites.some(s => s.name === n)).length;
  if (!await ask(`Delete ${some(names.length, sites === names.length ? 'old website' : sites ? 'item' : 'old folder')} from your server?`, sites ? 'The websites go offline and their files are deleted for ever. Check that nobody on this list replied to you.' : 'The files are deleted for ever.', [['yes', `Delete ${names.length}`, 'red']], { names })) return;
  old = await api('/old/delete', { slugs: names });
  chosen.clear();
  last = '';
  await loadOld();
  scrollTo({ top: 0 });
}

// ---- Settings ----
async function showSettings() {
  if (!shops.length) await loadShops();
  if (route() !== 'settings') return;
  main.innerHTML = h`<h1>Settings</h1>
    <section class="card"><h2>Alarm on your phone</h2><p>A free service can look at your server every 5 minutes, day and night. Your phone rings when the websites are down, the disk is almost full, a certificate or a client’s domain stops working, or a backup fails.</p>
      <div id="alarm" hidden><p>You do this once:</p><ol><li>Make a free account at <a class="link" href="https://uptimerobot.com" target="_blank" rel="noopener">uptimerobot.com</a>.</li><li>There, add a new monitor. Choose “HTTP(s)” and paste this address: <code>${location.origin}/health</code></li><li>Put the app UptimeRobot on your phone, sign in and allow its notifications.</li></ol>
      <button type="button" class="btn" data-copy="${location.origin}/health">Copy the address</button></div><p id="watched" class="hint">Checking…</p>
      <p class="hint">When your phone rings, open this dashboard. A red message at the top says what is wrong. If the dashboard doesn’t open, the server itself is down.</p></section>
    <form id="template" class="card"><h2>Your messages</h2><label for="text">The text for new shops</label><textarea id="text" name="text" rows="13" maxlength="4000">${template ?? standard}</textarea>
      <label for="again">The text for shops that did not answer</label><textarea id="again" name="again" rows="7" maxlength="4000">${templateAgain ?? standardAgain}</textarea>
      <p class="hint">These words are filled in for each shop: {name}, {link}, {app} (WhatsApp or Instagram), {domain} (an example address), {personal} (the sentence ChatGPT wrote about the shop) and {demo} (says that some prices are examples).</p>
      <div class="row"><button class="btn main">Save</button><button type="button" class="btn" data-original>Use the original texts</button></div></form>
    <form id="password" class="card"><h2>Password</h2><input type="text" name="username" autocomplete="username" value="${session.user}" hidden>
      <label>Current password<input name="current" type="password" autocomplete="current-password" required maxlength="256"></label>
      <label>New password<input name="next" type="password" autocomplete="new-password" required minlength="10" maxlength="256"></label>
      <p class="hint">At least 10 characters. Other devices are signed out.</p><button class="btn main">Change password</button></form>
    <section id="two-step" class="card"></section>
    <section class="card"><h2>Security certificates</h2><div id="certificates">Checking…</div></section>`;
  twoStep($('#two-step'));
  const { watched, soon, certificates = [] } = await api('/server').catch(() => ({})), el = $('#certificates');
  if (!el) return;
  const works = watched && Date.now() - new Date(watched) < 36e5;
  $('#alarm').hidden = works;
  $('#watched').innerHTML = works ? h`<b class="good">It works.</b> The service looked ${when(watched)}.` : watched ? h`<b class="bad">It stopped.</b> The service looked ${when(watched)} for the last time.` : 'The service has not looked yet. When it is set up, you see it here after 5 minutes.';
  const late = certificates.filter(c => new Date(c.until) - Date.now() < soon * 864e5);
  el.innerHTML = h`${certificates.length ? h`<ul>${certificates.map(c => h`<li>${c.host}: <span class="${late.includes(c) ? 'bad' : ''}">valid until ${date(new Date(c.until), true)}</span></li>`)}</ul>` : 'Not checked yet.'}
    ${late.length ? h`<p class="bad">Not renewed by itself. Run this on the server, in PowerShell as administrator:</p><code>C:\\Tools\\simple-acme\\app\\wacs.exe --setuptaskscheduler</code><code>C:\\Tools\\simple-acme\\app\\wacs.exe --renew</code>` : certificates.length ? h`<p class="hint">They renew by themselves before that day.</p>` : ''}`;
}

// ---- Everything you can press ----
const pages = { demos: showDemos, real: showReal, old: showOld, settings: showSettings };
const route = () => pages[location.hash.slice(1)] ? location.hash.slice(1) : 'demos';
async function show() {
  const page = route();
  clearTimeout(timer);
  for (const a of document.querySelectorAll('nav a')) if (a.hash === '#' + page) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  try { await pages[page](); }
  // You may have opened another page while this one was loading.
  catch (e) { if (route() === page) main.innerHTML = h`<p class="bad">${e.message}</p><button class="btn" data-reload>Try again</button>`; }
}
document.addEventListener('click', e => {
  const el = e.target.closest('button');
  if (!el || el.closest('dialog, #real')) return;      // these look after their own buttons
  const d = el.dataset, slug = el.closest('[data-slug]')?.dataset.slug;
  if ('reload' in d) show();
  else if ('refresh' in d) location.reload();
  else if (d.filter) { filter = d.filter; drawTools(); drawList(); }
  else if ('get' in d) attempt(() => start({ all: true }));
  else if ('byName' in d) { byName = !byName; el.setAttribute('aria-expanded', String(byName)); $('#add .one').hidden = !byName; if (!job?.running) { job = null; drawJob(); } if (byName) $('#repo').focus(); }
  else if (d.restore) attempt(() => start({ repo: d.restore, restore: true }));
  else if ('write' in d) write(shop(slug));
  else if ('unsent' in d) attempt(() => unsent(slug));
  else if ('more' in d) { opened = opened === slug ? null : slug; drawList(); $(`[data-slug="${slug}"] [data-more]`)?.focus(); }
  else if ('new' in d) newWebsite();
  else if ('newReal' in d) attempt(() => real?.create());
  else if ('real' in d) attempt(() => toReal(slug));
  else if (d.copy) attempt(async () => { await copy(d.copy); toast('Copied'); });
  else if ('update' in d) attempt(async () => {
    const s = shop(slug);
    if (s.edited && !await ask(`Replace ${s.name}?`, 'You changed this website here. The version from GitHub replaces it. Your version is kept too: open Edit, then Website, to switch back.', [['yes', 'Update from GitHub', 'main']])) return;
    scrollTo({ top: 0 });
    await start({ repo: s.repo, only: slug, replace: true });
  });
  else if ('delete' in d) attempt(() => remove([slug]));
  else if ('deletePicked' in d) attempt(() => remove([...picked]));
  else if ('unpick' in d) { picked.clear(); drawList(); }
  else if ('all' in d) tickAll(true);
  else if ('none' in d) tickAll(false);
  else if ('deleteOld' in d) attempt(deleteOld);
  else if ('original' in d) [$('#text').value, $('#again').value] = [standard, standardAgain];
  else if (el.id === 'logout') attempt(signOut);
});
document.addEventListener('change', e => {
  const el = e.target, d = el.dataset, slug = el.closest('[data-slug]')?.dataset.slug;
  if (el.closest('dialog, #real')) return;
  if ('pick' in d) { picked[el.checked ? 'add' : 'delete'](slug); drawList(); $(`[data-slug="${slug}"] [data-pick]`)?.focus(); }
  else if ('status' in d) attempt(() => change(slug, { status: el.value })).then(() => { drawTools(); drawList(); if (shop(slug).status === 'paid') attempt(() => toReal(slug)); });
  else if ('notes' in d) attempt(async () => { await change(slug, { notes: el.value }); toast('Note saved'); });
  else if (d.old) { chosen[el.checked ? 'add' : 'delete'](d.old); drawOldBulk(); }
});
document.addEventListener('input', e => {
  if (e.target.id === 'search') { words = e.target.value.trim().toLowerCase(); drawList(); }
  if (e.target.id === 'old-search') { oldWords = e.target.value.trim().toLowerCase(); document.querySelectorAll('.site').forEach(li => { const s = [...old.sites, ...old.extras].find(x => x.name === $('[data-old]', li).dataset.old); li.hidden = !matches(s); }); }
});
document.addEventListener('submit', e => {
  const form = e.target;
  if (form.method === 'dialog') return;
  e.preventDefault();
  const data = Object.fromEntries(new FormData(form));
  if (form.id === 'add') attempt(async () => { await start({ repo: data.repo }); if (!job?.error) form.reset(); });
  if (form.id === 'template') attempt(async () => {
    // A text that is empty or still the original one is not kept as an own text.
    const own = (text, original) => { const clean = text.replaceAll('\r', '').trim(); return clean && clean !== original ? clean : null; };
    const [first, again] = [own(data.text, standard), own(data.again, standardAgain)];
    await api('/message', { text: first, again });
    [template, templateAgain] = [first, again];
    [$('#text').value, $('#again').value] = [first ?? standard, again ?? standardAgain];
    toast('Messages saved');
  });
  if (form.id === 'password') attempt(async () => { await api('/password', { current: data.current, next: data.next }); await signIn(); form.reset(); toast('Password changed'); });
});
addEventListener('hashchange', show);
// Fresh visit numbers when you come back to this tab, unless you are typing.
addEventListener('focus', () => {
  const page = route();
  if (!['demos', 'real'].includes(page) || !session.csrf || job?.running || document.querySelector('dialog') || document.activeElement?.matches('textarea,select,input')) return;
  loadShops().then(() => { if (route() !== page) return; drawWarnings(); if (page === 'real') real?.draw(); else { drawTools(); drawList(); } }).catch(() => {});
});

try { await signIn(); show(); }
catch (e) { main.innerHTML = h`<p class="bad">${e.message}</p><button class="btn" data-refresh>Try again</button>`; }
