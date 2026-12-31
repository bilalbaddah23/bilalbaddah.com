// Small helpers for the dashboard and the editor.
export const $ = (selector, from = document) => from.querySelector(selector);

// h`<b>${text}</b>` makes HTML in which every value is escaped, except other pieces made with h.
class Html { constructor(text) { this.text = text; } toString() { return this.text; } }
const piece = v => v == null || v === false || v === true ? '' : v instanceof Html ? v.text : Array.isArray(v) ? v.map(piece).join('') : String(v).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
export const h = (parts, ...values) => new Html(parts.reduce((all, part, i) => all + piece(values[i - 1]) + part));

export const some = (n, one, many = one + 's') => `${n.toLocaleString('en')} ${n === 1 ? one : many}`;
const clock = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' });
export const date = (d, year) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', ...(year ? { year: 'numeric' } : {}) }).format(d);
export function when(time) {
  const d = new Date(time), now = new Date(), days = Math.round((new Date(now.toDateString()) - new Date(d.toDateString())) / 864e5);
  return days <= 0 ? `today ${clock.format(d)}` : days === 1 ? `yesterday ${clock.format(d)}` : days < 7 ? `${days} days ago` : date(d, d.getFullYear() !== now.getFullYear());
}
export const money = (n, currency) => {
  const text = n.toLocaleString('en-US', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 });
  return { USD: '$' + text, EUR: '€' + text, LBP: text + ' L.L.' }[currency] ?? `${text} ${currency}`;
};
export const photo = (base, src, version) => `${base}${src.split('/').map(encodeURIComponent).join('/')}?v=${version}`;

// ---- The server ----
// An error with "away" means that the website didn't answer at all, for example because it is just starting again.
export const session = {};                  // user, shop (only for a client) and the token for changes
export async function start() {
  Object.assign(session, await api('/session'));
  session.clock = session.time - Date.now();
}
export const on = { signedOut() { location.href = '/admin/login'; } };
export async function api(path, body, again) {
  const file = body instanceof Blob;
  let r;
  try { r = await fetch('/admin/api' + path, body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': file ? 'application/octet-stream' : 'application/json', 'X-CSRF-TOKEN': session.csrf }, body: file ? body : JSON.stringify(body) }); }
  catch { throw Object.assign(Error('No connection to the server. Check your internet and try again.'), { away: true }); }
  if (r.status === 401) { on.signedOut(); throw Error('You are signed out.'); }
  const data = await r.json().catch(() => ({}));
  // Signing in or changing the password in another tab gives a new token.
  if (data.renew && !again) { await start(); return api(path, body, true); }
  if (!r.ok) throw Object.assign(Error(data.error ?? (r.status === 413 ? 'This file is too big.' : 'Something went wrong. Try again.')), { data, away: r.status >= 500 && !data.error });
  return data;
}
export async function signOut() {
  const leave = () => fetch('/admin/logout', { method: 'POST', headers: { 'X-CSRF-TOKEN': session.csrf } });
  if (!(await leave()).ok) { await start(); await leave(); }
  location.href = '/admin/login';
}

// ---- Messages and questions ----
let hush;
export function toast(text, { bad, label, run } = {}) {
  const el = $('.toast');
  el.innerHTML = h`<span>${text}</span>${label ? h`<button type="button">${label}</button>` : ''}`;
  if (label) $('button', el).onclick = () => { el.className = 'toast'; run(); };
  el.className = `toast on${bad ? ' bad' : ''}`;
  clearTimeout(hush);
  hush = setTimeout(() => { el.className = 'toast'; }, bad || label ? 7000 : 3000);
}
// Runs something from a click and shows what went wrong, if anything.
export const attempt = async work => { try { return await work(); } catch (e) { toast(e.message, { bad: true }); return undefined; } };

export function dialog(content) {
  const box = document.createElement('dialog');
  box.innerHTML = h`<form method="dialog">${content}</form>`;
  box.addEventListener('close', () => box.remove());
  document.body.append(box);
  box.showModal();
  return box;
}
// Asks something. "buttons" is a list of [answer, text, style]. The answer is empty when the question is cancelled.
export function ask(title, text, buttons, { names = [], cancel = 'Cancel' } = {}) {
  const box = dialog(h`<h2>${title}</h2><p>${text}</p>${names.length ? h`<div class="names"><ul>${names.map(n => h`<li>${n}</li>`)}</ul></div>` : ''}
    <div class="row">${buttons.map(([answer, label, style]) => h`<button class="btn ${style}" value="${answer}">${label}</button>`)}${cancel ? h`<button class="btn" value="" autofocus>${cancel}</button>` : ''}</div>`);
  return new Promise(done => box.addEventListener('close', () => done(box.returnValue)));
}
export async function copy(text) {
  try { await navigator.clipboard.writeText(text); return; } catch { /* older browsers */ }
  const box = document.createElement('textarea');
  box.value = text;
  ($('dialog[open]') ?? document.body).append(box);
  box.select();
  document.execCommand('copy');
  box.remove();
}
