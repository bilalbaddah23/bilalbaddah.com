// Only used inside the editor of the dashboard (/shop-name/?edit). The editor sends the shop while someone is typing;
// this page shows it at once, and tells the editor which text, photo or product was clicked.
(() => {
'use strict';
const html = document.documentElement;
document.head.insertAdjacentHTML('beforeend', `<style>
  [data-at]{cursor:pointer}[data-at]:hover{outline:2px solid #1f46ff;outline-offset:4px;border-radius:3px}
  .hero-photo[data-at]:hover,.gallery[data-at]:hover,.strip[data-at]:hover{outline-offset:-3px}
</style>`);

// Changes only what is different, so photos don't flicker and nothing starts moving again.
function sync(box, wanted) {
  let a = box.firstChild, b = wanted.firstChild;
  while (b) {
    const next = b.nextSibling;
    if (!a) box.append(b);
    else if (a.nodeName !== b.nodeName) { a.replaceWith(b); a = b.nextSibling; }
    else { renew(a, b); a = a.nextSibling; }
    b = next;
  }
  while (a) { const next = a.nextSibling; a.remove(); a = next; }
}
function renew(a, b) {
  if (a.nodeType !== 1) { if (a.data !== b.data) a.data = b.data; return; }
  const own = a.classList.contains('dock') && b.classList.contains('dock');   // shown and hidden while scrolling
  for (const { name, value } of [...b.attributes]) if (a.getAttribute(name) !== value && !(own && name === 'class')) a.setAttribute(name, value);
  for (const { name } of [...a.attributes]) if (!b.hasAttribute(name)) a.removeAttribute(name);
  if (a.id !== 'main' || b.firstChild) sync(a, b);
}

window.editor = shop => {
  shop.use((box, content) => { const t = document.createElement('template'); t.innerHTML = content; sync(box, t.content); });
  const tell = message => { if (parent !== window) parent.postMessage(message, location.origin); };
  let last = shop.path(), latest, loading = false;

  // Another look has its own style sheet. The page changes once that has arrived.
  function update(message) {
    latest = message;
    if (loading) return;
    if (message.shop.look === html.dataset.look) { apply(); return; }
    loading = true;
    const old = document.getElementById('look'), link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = message.styles[message.shop.look];
    link.onload = link.onerror = () => {
      old.remove();
      link.id = 'look';
      html.dataset.look = message.shop.look;
      loading = false;
      if (latest.shop.look === html.dataset.look) { apply(); document.fonts?.ready.then(() => dispatchEvent(new Event('resize'))); } else update(latest);
    };
    old.after(link);
  }
  function apply() {
    if (latest.vars && latest.vars !== html.getAttribute('style')) html.setAttribute('style', latest.vars);
    shop.update(latest.shop, latest.lang);
  }
  function open(path) { if (path !== shop.path()) shop.go(path); last = shop.path(); }
  // Shows where a field appears on the website.
  function find(key, product) {
    if (!product && shop.path() !== '') open('');
    const el = document.querySelector(`${product ? 'main ' : ''}[data-at="${CSS.escape(key)}"]`);
    if (!el) return;
    const at = el.getBoundingClientRect();
    if (at.top < 90 || at.bottom > innerHeight - 20) el.scrollIntoView({ block: at.height > innerHeight * .7 ? 'start' : 'center', behavior: 'smooth' });
    el.animate([{ outline: '3px solid #1f46ff', outlineOffset: '4px' }, { outline: '3px solid #1f46ff00', outlineOffset: '4px' }], { duration: 1500, easing: 'ease-in' });
  }

  addEventListener('message', e => {
    if (e.source !== parent || e.origin !== location.origin) return;
    const m = e.data;
    if (m.shop) update(m);
    if (m.open !== undefined) open(m.open);
    if (m.find) find(m.find, m.product);
  });
  document.addEventListener('click', e => {
    const el = e.target.closest('[data-at]');
    if (!el || parent === window) return;
    e.preventDefault();
    e.stopPropagation();
    const path = shop.path();
    tell({ edit: el.dataset.at, product: path.startsWith('p/') && el.closest('main') ? path.slice(2) : null });
  }, true);
  // After every other click: did it open another page of the shop?
  addEventListener('click', () => { const path = shop.path(); if (path !== last) { last = path; tell({ page: path }); } });
  tell({ ready: true, colours: shop.colours });
};
})();
