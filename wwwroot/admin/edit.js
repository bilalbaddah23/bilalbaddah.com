// The editor of one website, for the owner and for the client of that website. Everything is changed here first and
// shown in the preview at once; Save puts it online.
import { $, h, some, when, photo, session, start, on, api, toast, attempt, ask, dialog, money } from './common.js';
import { ordersTab, websiteTab } from './website.js';

const main = $('main'), frame = $('iframe'), small = matchMedia('(max-width: 999px)');
let slug, site;                       // the website as the server knows it
let asClient = new URLSearchParams(location.search).has('client');   // the owner looks at the page of the client
let data, saved = '', rev, vars;      // the shop as it is being changed, and the last version that is online
let lang = 'en', dirty = false, saving = false, uploads = 0, leaving = false;
let wrong = null;                     // the field the server refused: { key, id, text }
let words = '', pricing = false, scrolled = 0;

// The same text for the same shop, whatever order its fields are in.
const text = value => JSON.stringify(value, (_, v) => v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]])) : v);
const product = id => data.products.find(p => p.id === id);
const picture = f => photo(site.base, f.src, site.version);
const nameOf = p => p.name || p.name_ar || 'No name yet';
const temporary = () => `~${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;   // until the server gives the product its address

// ---- Where you are: #products, #products/linen-blazer, #shop, #website/domain, … ----
const tabs = { products: 'Products', shop: 'Shop', design: 'Design', orders: 'Orders', website: 'Website' };
const allowed = () => Object.keys(tabs).filter(t => t === 'website' || data);
function route() {
  const [tab, id] = location.hash.slice(1).split('/');
  return { tab: allowed().includes(tab) ? tab : allowed()[0], id: id && decodeURIComponent(id) };
}
const opened = () => { const { tab, id } = route(); return tab === 'products' && id ? product(id) : undefined; };
const scroller = () => small.matches ? document.scrollingElement : main;

// ---- Fields ----
const numbers = new Set(['price', 'old_price', 'delivery_fee', 'free_delivery_from']);
// "12,50" and "12.50" are the same price; "1,500,000" has thousands marks. Anything else stays as it is written,
// so the server can say what is wrong with it.
function number(value) {
  const clean = value.replace(/\s/g, '').replace(/[.,](?=\d{3}(\D|$))/g, '').replace(',', '.');
  return clean === '' ? '' : /^\d+(\.\d+)?$/.test(clean) ? +clean : value;
}
function set(thing, key, value) {
  if (value === '' || value == null || value === false || Array.isArray(value) && !value.length && key !== 'photos') delete thing[key]; else thing[key] = value;
}
const problem = (key, id) => wrong?.key === key && wrong.id === id ? h`<small class="bad" id="problem">${wrong.text}</small>` : '';
// One text of the shop or the open product. Texts with "ar" also exist in Arabic; the language switch chooses.
function field(key, label, { ar, hint, rows, max = 200, example = '', type = 'text', unit, list } = {}) {
  const thing = opened() ?? data, id = opened()?.id, arabic = ar && lang === 'ar', k = arabic ? key + '_ar' : key, value = thing[k] ?? '', bad = problem(k, id);
  const more = h`id="f-${k}" data-field="${k}" maxlength="${max}" ${arabic ? h`dir="rtl" lang="ar"` : ''} placeholder="${arabic ? thing[key] ?? '' : example}" ${bad ? h`aria-invalid="true" aria-describedby="problem"` : ''}`;
  return h`<div class="field"><label for="f-${k}">${label}${arabic ? ' in Arabic' : ''}</label>${rows ? h`<textarea rows="${rows}" ${more}>${value}</textarea>`
    : h`<div class="${unit ? 'unit' : ''}">${unit ? h`<i>${unit}</i>` : ''}<input type="${type}" value="${value}" autocomplete="off" ${numbers.has(key) ? h`inputmode="decimal"` : ''} ${list ? h`list="${list}"` : ''} ${more}></div>`}${bad}${hint ? h`<small>${hint}</small>` : ''}</div>`;
}
const tick = (key, label, hint, thing) => h`<label class="tick-row"><input type="checkbox" class="toggle" data-field="${key}" ${thing[key] ? h`checked` : ''}><span>${label}${hint ? h`<small>${hint}</small>` : ''}</span></label>`;
const sign = () => ({ USD: '$', EUR: '€', LBP: 'L.L.' })[data.currency] ?? data.currency;
const arabicNote = what => h`<p class="note">You are writing the Arabic version. ${what} <button type="button" class="link" data-lang="en">Back to English</button></p>`;

// ---- Products ----
const labels = p => [p.sold_out && h`<em class="mark">Sold out</em>`, p.hidden && h`<em class="mark">Hidden</em>`, !p.photos.length && h`<em class="mark bad">No photo, so visitors don't see it</em>`, p.price_is_demo && h`<em class="mark demo">Demo price</em>`].filter(Boolean);
const thumb = p => h`<span class="thumb">${p.photos[0] ? h`<img src="${picture(p.photos[0])}" alt="" loading="lazy">` : ''}</span>`;
const matches = p => !words || `${p.name ?? ''} ${p.name_ar ?? ''} ${p.type ?? ''}`.toLowerCase().includes(words);
const typesOf = () => [...new Set(data.products.map(p => p.type).filter(Boolean))];

function productList() {
  const all = data.products;
  if (lang === 'ar') return arabicNames();
  if (pricing) return priceList();
  return h`<div class="bar"><h1>Products</h1><button type="button" class="btn main" data-do="add">Add product</button></div>
    ${all.length ? h`<div class="bar"><input type="search" id="search" placeholder="Search ${some(all.length, 'product')}" aria-label="Search a product" value="${words}"><button type="button" class="btn" data-do="prices">Change prices</button></div>
    <ul class="items" id="items">${items()}</ul>${all.length > 1 ? h`<p class="hint">The first products are at the top of the website. Drag <b>⠿</b> to move one.</p>` : ''}`
    : h`<div class="empty"><p>No products yet. Add the first one with a few photos, a name and a price.</p></div>`}`;
}
const items = () => {
  const list = data.products.filter(matches);
  return list.length ? h`${list.map(p => h`<li data-id="${p.id}" class="${p.hidden || !p.photos.length ? 'dim' : ''}">${words ? '' : h`<button type="button" class="grip" data-grip aria-label="Move ${nameOf(p)}. Press the arrow keys up or down.">⠿</button>`}
    <a href="#products/${encodeURIComponent(p.id)}">${thumb(p)}<span class="what"><b>${nameOf(p)}</b><span>${[p.type, ...labels(p)].filter(Boolean).map((x, i) => h`${i ? ' ' : ''}${x}`)}</span></span><span class="cost">${typeof p.price === 'number' ? h`${money(p.price, data.currency)}${p.old_price ? h`<s>${money(p.old_price, data.currency)}</s>` : ''}` : h`<span class="hint">No price</span>`}</span></a></li>`)}` : h`<li class="empty">No product matches.</li>`;
};

function priceList() {
  const types = typesOf(), sale = data.products.some(p => p.old_price);
  return h`<button type="button" class="back" data-do="prices">All products</button><h1>Prices</h1>
    <details class="card"><summary>Discount for many products</summary><form class="sale" id="sale"><label>Products<select name="type"><option value="">All products</option>${types.map(t => h`<option>${t}</option>`)}</select></label><label>Discount<div class="unit"><i>%</i><input name="off" inputmode="numeric" maxlength="2" required pattern="[0-9]{1,2}" placeholder="20"></div></label><button class="btn main">Apply</button></form>
      <p class="hint">Customers see the old price crossed out.</p>${sale ? h`<button type="button" class="btn" data-do="end-sale">End all discounts</button>` : ''}</details>
    <div class="prices"><p aria-hidden="true"><span></span><span>Price</span><span>Before discount</span></p>${data.products.map(p => h`<div data-id="${p.id}">${thumb(p)}<div class="what"><b>${nameOf(p)}</b><span>${p.price_is_demo ? h`<em class="mark demo" data-demo>Demo price</em>` : ''}</span></div>
      <input data-field="price" inputmode="decimal" autocomplete="off" maxlength="14" value="${p.price ?? ''}" aria-label="Price of ${nameOf(p)}"><input data-field="old_price" inputmode="decimal" autocomplete="off" maxlength="14" value="${p.old_price ?? ''}" aria-label="Price of ${nameOf(p)} before the discount">${problem('price', p.id)}${problem('old_price', p.id)}</div>`)}</div>`;
}
function arabicNames() {
  const types = typesOf(), named = data.products.filter(p => p.name_ar).length, enough = named > data.products.length / 2;
  return h`<h1>Products in Arabic</h1>${arabicNote('Photos and prices are the same in both languages.')}
    ${data.products.length ? h`<p class="hint">${enough ? 'Visitors can switch the website to Arabic.' : `${named} of ${some(data.products.length, 'product')} ${named === 1 ? 'has' : 'have'} an Arabic name. Visitors can switch to Arabic when more than half have one.`}</p>` : ''}
    ${types.length ? h`<h2>Types</h2><div class="pairs">${types.map((t, i) => h`<label for="t${i}">${t}</label><input id="t${i}" data-type="${t}" dir="rtl" lang="ar" maxlength="40" value="${data.products.find(p => p.type === t && p.type_ar)?.type_ar ?? ''}">`)}</div>` : ''}
    ${data.products.length ? h`<h2>Names</h2><div class="pairs">${data.products.map((p, i) => h`<a href="#products/${encodeURIComponent(p.id)}">${thumb(p)}<span>${p.name || 'No English name'}</span></a><input data-field="name_ar" data-id="${p.id}" id="n${i}" dir="rtl" lang="ar" maxlength="90" value="${p.name_ar ?? ''}" aria-label="Arabic name of ${nameOf(p)}">`)}</div><p class="hint">Open a product to write its text in Arabic.</p>` : h`<div class="empty"><p>No products yet.</p></div>`}`;
}

function productForm(p) {
  const back = h`<a class="back" href="#products">All products</a>`;
  if (lang === 'ar') return h`${back}<h1>${nameOf(p)}</h1>${arabicNote('Photos and prices are the same in both languages.')}${field('name', 'Name', { ar: true, max: 90 })}${field('text', 'Text', { ar: true, rows: 6, max: 900 })}`;
  const wrongPhoto = problem('photos', p.id);
  return h`${back}<h1 id="heading">${p.name || 'New product'}</h1>
    <div id="photos">${photos(p)}</div>${wrongPhoto}
    ${field('name', 'Name', { max: 90, example: 'Linen blazer' })}
    <div class="two">${field('price', 'Price', { unit: sign(), max: 14, hint: p.price == null ? 'Without a price, customers see “Ask for the price”.' : '' })}${field('old_price', 'Price before discount', { unit: sign(), max: 14 })}</div>
    ${site.real ? '' : tick('price_is_demo', 'Demo price', 'Visitors see that this price is only an example.', p)}
    ${field('type', 'Type', { max: 40, example: 'Dresses', list: 'types', hint: 'Products of the same type are shown together.' })}<datalist id="types">${typesOf().map(t => h`<option value="${t}">`)}</datalist>
    <div id="chips-sizes">${chips(p, 'sizes')}</div><div id="chips-colors">${chips(p, 'colors')}</div>
    ${field('text', 'Text', { rows: 5, max: 900, example: 'Fabric, fit, length, what it goes with…' })}
    ${field('post', 'Instagram post', { type: 'url', max: 300, example: 'https://www.instagram.com/p/…' })}
    <div class="card tight">${tick('sold_out', 'Sold out', 'It stays on the website, but nobody can order it.', p)}${tick('hidden', 'Hidden', 'Visitors don’t see it. You can show it again later.', p)}</div>
    <div class="row">${data.products[0] === p ? '' : h`<button type="button" class="btn" data-do="first">Move to the top</button>`}<button type="button" class="btn" data-do="double">Duplicate</button><button type="button" class="btn red-line" data-do="delete">Delete</button></div>`;
}

// Sizes and colours: type one and press Enter, or tap a suggestion.
const colours = new Map();            // the colour names the shop design knows, sent by the preview
const dot = name => { const c = colours.get(name.toLowerCase()); return c ? h`<i class="dot" data-c="${c}"></i>` : ''; };
const paint = () => document.querySelectorAll('[data-c]').forEach(el => { el.style.background = el.dataset.c; el.style.color = el.dataset.b ?? ''; });
function chips(p, key) {
  const size = key === 'sizes', has = p[key] ?? [], used = new Map();
  for (const x of data.products) for (const v of x[key] ?? []) used.set(v, (used.get(v) ?? 0) + 1);
  const letters = ['XXS', 'XS', 'S', 'M', 'L', 'XL', 'XXL'], place = v => letters.includes(v.toUpperCase()) ? letters.indexOf(v.toUpperCase()) - 99 : parseFloat(v) || 999;
  const known = [...used].sort((a, b) => b[1] - a[1]).map(([v]) => v).slice(0, 12);
  if (size) known.sort((a, b) => place(a) - place(b));
  const usual = size ? ['XS', 'S', 'M', 'L', 'XL', 'XXL', '36', '37', '38', '39', '40', '41', 'One size'] : ['Black', 'White', 'Beige', 'Brown', 'Grey', 'Navy', 'Blue', 'Green', 'Red', 'Pink', 'Gold', 'Silver'];
  const offers = [...new Set([...known, ...(known.length > 5 ? [] : usual)])].filter(v => !has.some(x => x.toLowerCase() === v.toLowerCase())).slice(0, 14);
  return h`<div class="field"><label for="i-${key}">${size ? 'Sizes' : 'Colours'}</label><div class="tokens">${has.map((v, i) => h`<span class="token">${size ? '' : dot(v)}${v}<button type="button" data-drop="${key},${i}" aria-label="Remove ${v}">×</button></span>`)}<input id="i-${key}" data-chip="${key}" maxlength="${size ? 24 : 30}" autocomplete="off" enterkeyhint="done" placeholder="${has.length ? 'Another one' : size ? 'Type a size, press Enter' : 'Type a colour, press Enter'}"></div>
    ${offers.length ? h`<div class="offers">${offers.map(v => h`<button type="button" data-offer="${key}" value="${v}">${size ? '' : dot(v)}${v}</button>`)}</div>` : ''}${size ? '' : h`<small>Write colours in English. Arabic visitors see them in Arabic.</small>`}</div>`;
}
function drawChips(p, key, focus) {
  $(`#chips-${key}`).innerHTML = chips(p, key);
  paint();
  if (focus) $(`#i-${key}`).focus();
}
function addChips(p, key, value, focus) {
  const list = p[key] ?? [];
  $(`#i-${key}`).value = '';          // a browser says "change" once more when a field that was written in is replaced
  for (const v of value.split(/[,،;]/).map(x => x.trim()).filter(Boolean)) if (list.length < (key === 'sizes' ? 30 : 20) && !list.some(x => x.toLowerCase() === v.toLowerCase())) list.push(v);
  set(p, key, list);
  drawChips(p, key, focus);
  changed();
}

// ---- Photos ----
const loading = new Map();            // where photos are being sent: "*logo", "*hero" or the id of a product
const wait = where => Array.from({ length: loading.get(where) ?? 0 }, () => h`<span class="photo-box wait" role="status" aria-label="Sending a photo"></span>`);
const picker = (where, label, many) => h`<label class="add-photo"><input type="file" accept="image/jpeg,image/png,image/webp" ${many ? h`multiple` : ''} data-upload="${where}"><b>+</b><span>${label}</span></label>`;
const photos = p => h`<div class="photos" data-area="${p.id}">${p.photos.map((f, i) => h`<figure class="photo-box"><img src="${picture(f)}" alt="Photo ${i + 1}">${i ? h`<button type="button" class="first" data-main="${i}">Make main</button>` : h`<figcaption>Main photo</figcaption>`}<button type="button" class="drop" data-unphoto="${i}" aria-label="Remove photo ${i + 1}">×</button></figure>`)}${wait(p.id)}${p.photos.length + (loading.get(p.id) ?? 0) < 12 ? picker(p.id, p.photos.length ? 'Add' : 'Add photos', true) : ''}</div>`;
function drawPhotos(where) {
  if (opened()?.id === where) $('#photos').innerHTML = photos(opened());
  else if (route().tab === 'design') redraw();
}
// Photos from a phone are far bigger than a website needs. A smaller copy is sent, which also leaves out where the
// photo was taken.
async function smaller(file, most, png) {
  const url = URL.createObjectURL(file), img = new Image();
  try {
    img.src = url;
    await img.decode();
    const scale = Math.min(1, most / Math.max(img.naturalWidth, img.naturalHeight)), canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const c = canvas.getContext('2d');
    c.imageSmoothingQuality = 'high';
    if (!png) { c.fillStyle = '#fff'; c.fillRect(0, 0, canvas.width, canvas.height); }
    c.drawImage(img, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise(done => canvas.toBlob(done, png ? 'image/png' : 'image/jpeg', .86));
    if (blob) return blob;
  } catch { /* said below */ } finally { URL.revokeObjectURL(url); }
  throw Error(/\.hei[cf]$/i.test(file.name) ? 'This browser can’t open iPhone photos (HEIC). Send them from your iPhone, or save them as JPG first.' : `“${file.name}” can’t be opened. Choose a JPG or PNG photo.`);
}
async function upload(where, files) {
  const item = where[0] === '*' ? null : product(where), key = where.slice(1), room = item ? 12 - item.photos.length - (loading.get(where) ?? 0) : 1;
  const list = [...files].slice(0, room);
  if (item && files.length > room) toast('A product can have 12 photos.', { bad: true });
  if (!list.length) return;
  loading.set(where, (loading.get(where) ?? 0) + list.length);
  uploads += list.length;
  drawPhotos(where); drawSave();
  // One after the other, so they arrive in the order they were chosen.
  for (const file of list) {
    try {
      const sent = await api(`/site/${slug}/photo`, await smaller(file, item ? 1600 : key === 'logo' ? 600 : 1900, !item && key === 'logo'));
      if (item) product(where)?.photos.push(sent); else data[key] = sent;
    } catch (e) { toast(e.message, { bad: true }); }
    loading.set(where, loading.get(where) - 1);
    uploads--;
    changed();
    drawPhotos(where);
  }
}

// ---- The shop's own texts ----
function shopForm() {
  const arabic = lang === 'ar';
  return h`<h1>${arabic ? 'Shop in Arabic' : 'Shop'}</h1>${arabic ? arabicNote('Numbers and links are the same in both languages.') : ''}
    <section class="card"><h2>Name and texts</h2>
      ${field('name', 'Name of the shop', { ar: true, max: 60 })}${field('tagline', 'Headline', { ar: true, max: 160, example: 'Linen and light for every day', hint: 'The big sentence on the first page.' })}
      ${field('sells', 'What you sell', { ar: true, max: 80, example: 'Women’s clothing' })}${field('about', 'About the shop', { ar: true, rows: 5, max: 1200 })}
      ${field('notice', 'Announcement', { ar: true, max: 160, example: 'New collection is here', hint: 'A line at the very top of every page. Leave it empty to show the delivery there.' })}</section>
    ${arabic ? '' : h`<section class="card"><h2>Contact</h2>
      ${field('whatsapp', 'WhatsApp number', { type: 'tel', max: 40, example: '+961 3 123 456', hint: 'Orders are sent to this number.' })}${field('instagram', 'Instagram', { max: 200, example: 'roseboutique', hint: data.whatsapp ? '' : 'Without a WhatsApp number, orders go to this Instagram.' })}
      ${field('phone', 'Phone to call', { type: 'tel', max: 40, example: '+961 1 234 567' })}<div class="two">${field('facebook', 'Facebook', { max: 300, example: 'Name or link' })}${field('tiktok', 'TikTok', { max: 200, example: 'roseboutique' })}</div></section>`}
    <section class="card"><h2>Address</h2>
      <div class="two">${field('city', 'City', { ar: true, max: 60, example: 'Beirut' })}${field('address', 'Street', { ar: true, example: 'Hamra Street, near the bank' })}</div>
      ${field('hours', 'Opening hours', { ar: true, example: 'Monday to Saturday, 10:00 to 20:00' })}${arabic ? '' : field('map', 'Google Maps link', { type: 'url', max: 600, example: 'https://maps.app.goo.gl/…' })}</section>
    <section class="card"><h2>Delivery and payment</h2>
      ${arabic ? '' : h`<div class="two">${field('delivery_fee', 'Delivery price', { unit: sign(), max: 14, hint: 'It is added to every order. Write 0 for free delivery.' })}${field('free_delivery_from', 'Free delivery from', { unit: sign(), max: 14 })}</div>`}
      ${field('delivery', 'About delivery', { ar: true, max: 300, example: 'All over Lebanon in 2 to 4 days' })}${field('payment', 'About payment', { ar: true, max: 300, example: 'Cash on delivery' })}${field('exchange', 'About exchange', { ar: true, max: 300, example: 'Within 3 days, with the tag on' })}
      ${arabic ? '' : h`<div class="field"><label for="f-currency">Currency</label><select id="f-currency" data-field="currency">${[...new Set(['USD', 'LBP', 'EUR', data.currency])].map(c => h`<option value="${c}" ${c === data.currency ? h`selected` : ''}>${{ USD: 'US dollar', LBP: 'Lebanese pound', EUR: 'Euro' }[c] ?? c}</option>`)}</select></div>`}</section>`;
}

// ---- Design ----
const looks = { bold: ['Bold', 'Streetwear, shoes, men'], soft: ['Soft', 'Kids, gifts, handmade'], clean: ['Clean', 'Boutiques, bags, jewellery'] };
const pairs = [['#17161a', '#ffffff'], ['#5a3a2e', '#fbf6ef'], ['#c9577a', '#fff5f7'], ['#c4272f', '#ffffff'], ['#2f5d43', '#f7f5ec'], ['#1c2848', '#f8f9fc'], ['#d0a84f', '#17130d'], ['#6d4194', '#faf7fd'], ['#e2682a', '#fffaf4'], ['#3f7fb3', '#f2f8fd']];
let fonts;
const colour = key => vars?.match(new RegExp(`--${key}:(#[0-9a-f]{6})`))?.[1] ?? '#000000';
function designForm() {
  fonts ??= Promise.all([['Wide', 'archivo-wide', { weight: '700 900', stretch: '125%' }], ['Baloo', 'baloo', { weight: '400 800' }], ['Bodoni', 'bodoni', { weight: '400 600' }]]
    .map(([name, file, more]) => new FontFace(name, `url(${site.base}_/fonts/${file}.woff2)`, more).load().then(f => document.fonts.add(f)).catch(() => {})));
  const own = data.colors ?? {}, now = [colour('main'), colour('bg')];
  const area = (key, label, hint, buttons) => h`<div class="field"><span class="label">${label}</span><div class="photos ${key}" data-area="*${key}">${data[key] ? h`<figure class="photo-box"><img src="${picture(data[key])}" alt=""><button type="button" class="drop" data-unset="${key}" aria-label="Remove">×</button></figure>` : ''}${wait('*' + key)}${loading.get('*' + key) ? '' : picker('*' + key, data[key] ? 'Replace' : 'Add photo')}</div>${buttons}<small>${hint}</small></div>`;
  return h`<h1>Design</h1>
    <section class="card"><h2>Look</h2><div class="looks" role="radiogroup" aria-label="Look">${Object.entries(looks).map(([key, [name, about]]) => h`<label class="look ${key}"><input type="radio" name="look" value="${key}" ${data.look === key ? h`checked` : ''}><b data-c="${now[1]}" data-b="${now[0]}">Aa</b><span>${name}<small>${about}</small></span></label>`)}</div></section>
    <section class="card"><h2>Colours</h2><div class="two"><div class="field"><label for="c-main">Main colour</label><div class="colour"><input type="color" id="c-main" data-colour="main" value="${own.main ?? now[0]}"><output>${own.main ?? 'Automatic'}</output></div></div>
      <div class="field"><label for="c-bg">Background</label><div class="colour"><input type="color" id="c-bg" data-colour="background" value="${own.background ?? now[1]}"><output>${own.background ?? 'Automatic'}</output></div></div></div>
      <div class="pairs-of-colours">${pairs.map(([a, b], i) => h`<button type="button" data-pair="${i}" aria-label="Colours ${a} and ${b}"><i data-c="${b}"></i><i data-c="${a}"></i></button>`)}${data.colors ? h`<button type="button" class="link" data-pair="">Automatic</button>` : ''}</div>
      <p class="hint">The other colours follow by themselves, so texts are always easy to read.</p></section>
    <section class="card"><h2>Photos</h2>${area('hero', 'Cover photo', data.hero ? 'The big photo on the first page, and the one people see when you share the link.' : 'Without a cover photo, the photo of the first product is used.', data.products.some(p => p.photos.length) ? h`<div class="row"><button type="button" class="btn" data-do="choose-hero">Choose from the products</button></div>` : '')}
      ${area('logo', 'Logo', 'A small round picture beside the name. A square picture is best.', '')}</section>`;
}
// Colours are worked out by the server, the same way as on the website. Only the last answer counts.
let asked = 0;
async function recolour() {
  const mine = ++asked, q = new URLSearchParams({ look: data.look });
  if (data.colors?.main) q.set('main', data.colors.main);
  if (data.colors?.background) q.set('background', data.colors.background);
  const answer = await attempt(() => api(`/site/${slug}/colours?${q}`));
  if (!answer || mine !== asked) return;
  vars = answer.vars;
  show();
  if (route().tab !== 'design') return;
  document.querySelectorAll('.look b').forEach(el => { el.dataset.c = colour('bg'); el.dataset.b = colour('main'); });
  paint();
}
function chooseHero() {
  const all = data.products.flatMap(p => p.photos);
  const box = dialog(h`<h2>Choose the cover photo</h2><div class="choose">${all.map((f, i) => h`<button value="${i}" aria-label="Photo ${i + 1}"><img src="${picture(f)}" alt="" loading="lazy"></button>`)}</div><div class="row"><button class="btn" value="">Cancel</button></div>`);
  box.addEventListener('close', () => { if (box.returnValue !== '') { data.hero = { ...all[+box.returnValue] }; changed(); redraw(); } });
}

// ---- The page ----
const views = { products: () => opened() ? productForm(opened()) : productList(), shop: shopForm, design: designForm, orders: () => h`<div id="part"></div>`, website: () => h`<div id="part"></div>` };
const around = {                      // what the Orders and Website parts may use
  get site() { return site; }, get slug() { return slug; }, get place() { return route().id; }, get dirty() { return dirty; },
  get asClient() { return asClient; }, async reload() { await load(); drawTop(); }, open: use, restart: () => { leaving = true; location.reload(); },
};
async function load() {
  site = await api(`/site/${slug}`);
  // The server leaves this out for a client.
  if (asClient) delete site.owner;
}
function draw() {
  const { tab, id } = route();
  if (id && tab === 'products' && !opened()) history.replaceState(null, '', '#products');
  document.querySelectorAll('#tabs a').forEach(a => a.toggleAttribute('aria-current', a.hash === '#' + tab));
  main.innerHTML = h`${asClient ? h`<p class="note">This is what the client of ${site.name} sees. <a class="link" href="/admin/edit/${slug}#website">Back to your own page</a></p>` : ''}${views[tab]()}`;
  paint();
  if (tab === 'orders') attempt(() => ordersTab($('#part'), around));
  if (tab === 'website') attempt(() => websiteTab($('#part'), around));
}
// Draws again without losing the place where someone is typing.
function redraw() {
  const active = document.activeElement, id = main.contains(active) && active.id, at = id && active.selectionStart, y = scroller().scrollTop;
  draw();
  const el = id && document.getElementById(id);
  if (el) { el.focus({ preventScroll: true }); try { if (at != null) el.setSelectionRange(at, at); } catch { /* not a text field */ } }
  scroller().scrollTop = y;
}
function drawTop() {
  document.title = `${site.name} | Edit website`;
  $('#name').textContent = site.name;
  $('#state').textContent = site.paused ? 'Paused' : !site.owner ? '' : site.real ? 'Real website' : 'Demo';
  $('#state').className = `state ${site.paused ? 'paused' : site.real ? 'real' : ''}`;
  $('#back').hidden = !site.owner;
  $('#back').href = site.real ? '/admin#real' : '/admin#demos';
  $('#back span').textContent = site.real ? 'Real websites' : 'Demos';
  $('#visit').hidden = false;
  $('#visit').href = site.link;
  $('#lang').hidden = !data;
  $('#tabs').innerHTML = h`${allowed().map(t => h`<a href="#${t}">${tabs[t]}${t === 'orders' && site.orders ? h` <b>${site.orders}</b>` : ''}</a>`)}`;
  document.querySelectorAll('#tabs a').forEach(a => a.toggleAttribute('aria-current', a.hash === '#' + route().tab));
  drawSave();
}
function drawSave() {
  const button = $('#save');
  button.hidden = !data;
  button.disabled = saving || uploads > 0 || !dirty;
  button.textContent = uploads ? 'Sending photos…' : saving ? 'Saving…' : dirty ? 'Save' : 'Saved';
}

// ---- Every change ----
let soon;
function changed() {
  dirty = text(data) !== saved;
  drawSave();
  clearTimeout(soon);
  soon = setTimeout(() => { show(); keepDraft(); }, 50);
}
// What isn't saved yet stays in this browser, for when the page is closed by accident.
const draft = () => `webbloom-edit-${slug}${asClient ? '-client' : ''}`;
function keepDraft() { try { if (dirty) localStorage.setItem(draft(), JSON.stringify({ rev, data, at: Date.now() })); else localStorage.removeItem(draft()); } catch { /* private window */ } }
function readDraft() { try { return JSON.parse(localStorage.getItem(draft())); } catch { return null; } }

// Shows another version of the shop as a change that isn't saved yet.
function use(shop) {
  data = structuredClone(shop);
  recolour();
  changed();
  location.hash = 'products';
  redraw();
}

async function save(force) {
  if (saving || uploads || !dirty && !force) return !dirty;
  const sent = text(data), ids = data.products.map(p => p.id), out = structuredClone(data);
  for (const p of out.products) if (p.id.startsWith('~')) delete p.id;
  saving = true; wrong = null;
  drawSave();
  try {
    const answer = await api(`/site/${slug}/save`, { rev: force ? null : rev, shop: out });
    // New products now have their real address. Someone may have typed on while this was being sent.
    const real = new Map(ids.map((id, i) => [id, answer.shop.products[i]?.id ?? id])), { id } = route();
    if (text(data) === sent) data = answer.shop;
    else for (const p of data.products) p.id = real.get(p.id) ?? p.id;
    if (id && real.has(id) && real.get(id) !== id) { history.replaceState(null, '', `#products/${real.get(id)}`); tell({ open: `p/${real.get(id)}` }); }
    ({ rev, vars } = answer);
    saved = text(answer.shop);
    site.name = answer.shop.name;
    site.edited = answer.edited;
    saving = false;
    changed(); keepDraft(); drawTop();
    if (!$('#part')) redraw();
    toast(site.paused ? 'Saved. The website is still paused.' : 'Saved. The website is updated.');
    return true;
  } catch (e) {
    saving = false;
    drawSave();
    const { field, product: i, conflict } = e.data ?? {};
    if (conflict) await clash(e.message);
    else if (field) { wrong = { key: field, id: i == null ? undefined : ids[i], text: e.message }; openField(field, wrong.id); }
    else toast(e.message, { bad: true });
    return false;
  }
}
async function clash(message) {
  const answer = await ask('Which version do you want?', `${message} Only one of the two versions can stay.`, [['mine', 'Save my version', 'main'], ['theirs', 'Open the other version', '']]);
  if (answer === 'mine') await save(true);
  if (answer === 'theirs') { try { localStorage.removeItem(draft()); } catch { /* private window */ } leaving = true; location.reload(); }
}

// ---- The preview ----
let ready = false, page = '', before = '';
const tell = message => { if (ready) frame.contentWindow.postMessage(message, location.origin); };
function show() {
  const shop = structuredClone(data);
  for (const thing of [shop, ...shop.products]) for (const key of numbers) if (key in thing && typeof thing[key] !== 'number') delete thing[key];
  tell({ shop, vars, lang, styles: site.styles });
}
function openPreview() { if (!frame.src) frame.src = `${site.base}?edit`; }
function follow() {
  const p = opened(), next = p ? `p/${p.id}` : before;
  if (p && !page.startsWith('p/')) before = page;
  if (!p && !page.startsWith('p/')) return;
  page = next;
  tell({ open: next });
}
// The preview is one website page wide: a phone in its real size, or a computer made smaller to fit.
function measure() {
  const box = $('.stage'), computer = $('#preview').dataset.size === 'computer' && !small.matches, width = box.clientWidth, height = box.clientHeight;
  if (!width) return;
  const k = computer ? Math.min(1, width / 1280) : 1, w = small.matches ? width : computer ? 1280 : Math.min(390, width), tall = small.matches ? height : computer ? height / k : Math.min(height, 844);
  Object.assign(frame.style, { width: `${w}px`, height: `${tall}px`, transform: k < 1 ? `scale(${k})` : '' });
  Object.assign($('.device').style, { width: `${w * k}px`, height: `${tall * k}px` });
}
new ResizeObserver(measure).observe($('.stage'));
addEventListener('message', e => {
  if (e.source !== frame.contentWindow || e.origin !== location.origin) return;
  const m = e.data;
  if (m.ready) {
    ready = true;
    for (const [name, value] of m.colours) colours.set(name, value || 'linear-gradient(135deg,#e2574c,#f0b13c,#57a773,#3e7cb1)');
    paint(); show(); follow();
    if (opened() && lang === 'en') { drawChips(opened(), 'sizes'); drawChips(opened(), 'colors'); }
  }
  if (m.page !== undefined) {
    if (m.page.startsWith('p/') && !page.startsWith('p/')) before = page;
    page = m.page;
    if (page.startsWith('p/') && product(page.slice(2))) location.hash = `products/${encodeURIComponent(page.slice(2))}`;
  }
  if (m.edit) openField(m.edit, m.product ?? undefined);
});
// Opens the part of the editor where something is written, and puts the cursor there.
const places = { hero: 'design', logo: 'design' };
function openField(key, id) {
  peek(false);
  const arabic = lang === 'ar' && ['name', 'tagline', 'sells', 'about', 'notice', 'delivery', 'payment', 'exchange', 'city', 'address', 'hours', 'text'].includes(key);
  if (lang === 'ar' && !arabic && !key.endsWith('_ar')) setLang('en');
  const hash = `#${id ? `products/${encodeURIComponent(id)}` : places[key] ?? 'shop'}`;
  if (pricing) pricing = false;
  if (location.hash !== hash) history.pushState(null, '', hash);
  go();
  const el = document.getElementById({ photos: 'photos', sizes: 'i-sizes', colors: 'i-colors' }[key] ?? `f-${key}${arabic ? '_ar' : ''}`) ?? $(`[data-area="*${key}"]`, main);
  if (!el) return;
  el.scrollIntoView({ block: 'center' });
  if (el.matches('input,textarea,select')) el.focus({ preventScroll: true }); else { $('input', el)?.focus({ preventScroll: true }); }
}
// On a phone the form and the preview take turns.
function peek(on) {
  if (on) openPreview();
  document.body.classList.toggle('showing', on);
  $('#see').textContent = on ? 'Edit' : 'Preview';
  measure();
}

// ---- Going from part to part ----
let last = '';
function go() {
  // A new product that stayed empty is not kept.
  const old = last.startsWith('#products/~') && last !== location.hash ? product(decodeURIComponent(last.slice(10))) : null;
  if (old && !old.name && !old.name_ar && !old.photos.length && old.price == null && !loading.get(old.id)) { data.products.splice(data.products.indexOf(old), 1); changed(); }
  if (last === '#products' || last === '') scrolled = scroller().scrollTop;
  last = location.hash;
  if (route().tab !== 'products') pricing = false;
  draw();
  if (data) follow();
  scroller().scrollTop = route().tab === 'products' && !opened() ? scrolled : 0;
}
function setLang(to) {
  lang = to;
  document.querySelectorAll('#lang button').forEach(b => b.setAttribute('aria-pressed', b.dataset.lang === lang));
  redraw();
  show();
}
const round = n => data.currency === 'LBP' ? Math.round(n / 1000) * 1000 : n >= 10 ? Math.round(n) : Math.round(n * 2) / 2 || .5;
const actions = {
  add() { const p = { id: temporary(), name: '', photos: [] }; words = ''; data.products.unshift(p); changed(); location.hash = `products/${p.id}`; },
  prices() { pricing = !pricing; draw(); scroller().scrollTop = 0; },
  'end-sale'() { for (const p of data.products) if (p.old_price) { p.price = p.old_price; delete p.old_price; } changed(); redraw(); toast('All discounts are removed. Press Save.'); },
  first() { const p = opened(); data.products.splice(data.products.indexOf(p), 1); data.products.unshift(p); changed(); redraw(); toast(`${nameOf(p)} is the first product now.`); },
  double() { const p = opened(), twin = { ...structuredClone(p), id: temporary(), name: `${p.name} (copy)` }; data.products.splice(data.products.indexOf(p) + 1, 0, twin); changed(); location.hash = `products/${twin.id}`; },
  delete() {
    const p = opened(), i = data.products.indexOf(p);
    data.products.splice(i, 1);
    changed();
    location.hash = 'products';
    toast(`${nameOf(p)} is deleted.`, { label: 'Undo', run() { data.products.splice(Math.min(i, data.products.length), 0, p); changed(); redraw(); } });
  },
  'choose-hero': chooseHero,
};
document.addEventListener('click', e => {
  const el = e.target.closest('button');
  if (!el || el.closest('dialog')) return;
  const d = el.dataset, p = data && opened();
  if (d.do) actions[d.do]();
  else if (d.lang) setLang(d.lang);
  else if (d.size) { $('#preview').dataset.size = d.size; document.querySelectorAll('[data-size]').forEach(b => b.setAttribute('aria-pressed', b === el)); measure(); }
  else if (el.id === 'save') save();
  else if (el.id === 'see') peek(!document.body.classList.contains('showing'));
  else if (d.offer) addChips(p, d.offer, el.value);
  else if (d.drop) { const [key, i] = d.drop.split(','); const list = p[key].toSpliced(+i, 1); set(p, key, list); drawChips(p, key, true); changed(); }
  else if (d.main) { p.photos.unshift(...p.photos.splice(+d.main, 1)); changed(); drawPhotos(p.id); }
  else if (d.unphoto) { const i = +d.unphoto, [f] = p.photos.splice(i, 1); changed(); drawPhotos(p.id); toast('Photo removed.', { label: 'Undo', run() { product(p.id)?.photos.splice(i, 0, f); changed(); drawPhotos(p.id); } }); }
  else if (d.unset) { delete data[d.unset]; changed(); redraw(); }
  else if (d.pair !== undefined) { if (d.pair === '') delete data.colors; else data.colors = { main: pairs[d.pair][0], background: pairs[d.pair][1] }; changed(); recolour(); redraw(); }
});
main.addEventListener('input', e => {
  const el = e.target, d = el.dataset;
  if (el.id === 'search') { words = el.value.trim().toLowerCase(); $('#items').innerHTML = items(); return; }
  if (d.type !== undefined) { for (const p of data.products) if (p.type === d.type) set(p, 'type_ar', el.value); changed(); return; }
  if (d.colour) { data.colors = { ...data.colors, [d.colour]: el.value }; el.nextElementSibling.textContent = el.value; changed(); recolour(); return; }
  if (el.name === 'look') { data.look = el.value; changed(); recolour(); return; }
  if (!d.field) return;
  const row = el.closest('[data-id]'), thing = row ? product(row.dataset.id) : opened() ?? data, key = d.field;
  set(thing, key, el.type === 'checkbox' ? el.checked : numbers.has(key) ? number(el.value) : el.value);
  // A price that someone writes is a real one, until they say it isn't.
  if (key === 'price') { delete thing.price_is_demo; const box = $('[data-field="price_is_demo"]'); if (row) $('[data-demo]', row)?.remove(); else if (box) box.checked = false; }
  if (key === 'type') { const twin = data.products.find(p => p !== thing && p.type === el.value && p.type_ar); set(thing, 'type_ar', twin?.type_ar); }
  if (key === 'name' && opened()) $('#heading') && ($('#heading').textContent = el.value || 'New product');
  if (wrong?.key === key && wrong.id === (row ? row.dataset.id : opened()?.id)) { wrong = null; $('#problem')?.remove(); el.removeAttribute('aria-invalid'); }
  changed();
});
main.addEventListener('change', e => {
  const el = e.target, d = el.dataset;
  if (d.upload) { upload(d.upload, el.files); el.value = ''; }
  else if (d.chip && el.value.trim()) addChips(opened(), d.chip, el.value);
  else if (d.field === 'currency') redraw();
});
// Shows in the preview where the field you are in appears.
main.addEventListener('focusin', e => { const key = e.target.dataset.field ?? { 'i-sizes': 'sizes', 'i-colors': 'colors' }[e.target.id]; if (key && !e.target.closest('[data-id]') && !small.matches) tell({ find: key.replace(/_ar$/, '').replace(/^old_price$|^price_is_demo$/, 'price').replace(/^delivery_fee$|^free_delivery_from$/, 'delivery').replace(/^city$|^map$/, 'address'), product: opened()?.id }); });
main.addEventListener('submit', e => {
  if (e.target.id !== 'sale') return;
  e.preventDefault();
  const { type, off } = Object.fromEntries(new FormData(e.target)), list = data.products.filter(p => typeof p.price === 'number' && (!type || p.type === type));
  if (!(+off > 0)) return;
  for (const p of list) { const full = p.old_price ?? p.price; p.price = round(full * (1 - off / 100)); if (p.price < full) p.old_price = full; else delete p.old_price; }
  changed(); redraw();
  toast(`${off}% discount on ${some(list.length, 'product')}. Press Save.`);
});
document.addEventListener('keydown', e => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); if (data) save(); return; }
  const d = e.target.dataset ?? {};
  if (d.chip && (e.key === 'Enter' || e.key === ',' || e.key === '،')) { e.preventDefault(); if (e.target.value.trim()) addChips(opened(), d.chip, e.target.value, true); }
  else if (d.chip && e.key === 'Backspace' && !e.target.value && opened()[d.chip]) { set(opened(), d.chip, opened()[d.chip].slice(0, -1)); drawChips(opened(), d.chip, true); changed(); }
  else if ('grip' in d && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
    e.preventDefault();
    const id = e.target.closest('[data-id]').dataset.id, i = data.products.indexOf(product(id)), to = i + (e.key === 'ArrowUp' ? -1 : 1);
    if (to < 0 || to >= data.products.length) return;
    data.products.splice(to, 0, ...data.products.splice(i, 1));
    changed();
    $('#items').innerHTML = items();
    $(`[data-id="${CSS.escape(id)}"] [data-grip]`).focus();
  }
});
// Dragging a product. The others move around it, so the finger never loses it.
main.addEventListener('pointerdown', e => {
  const grip = e.target.closest('[data-grip]');
  if (!grip || e.button) return;
  e.preventDefault();
  grip.setPointerCapture(e.pointerId);
  const li = grip.closest('li'), middle = el => { const r = el.getBoundingClientRect(); return r.top + r.height / 2; };
  let y = e.clientY, timer;
  li.classList.add('moving');
  const step = () => {
    const box = scroller(), top = small.matches ? 120 : box.getBoundingClientRect().top + 50, bottom = small.matches ? innerHeight - 110 : box.getBoundingClientRect().bottom - 50;
    if (y < top) box.scrollTop -= 14; else if (y > bottom) box.scrollTop += 14;
    while (li.nextElementSibling && y > middle(li.nextElementSibling)) li.before(li.nextElementSibling);
    while (li.previousElementSibling && y < middle(li.previousElementSibling)) li.after(li.previousElementSibling);
    timer = requestAnimationFrame(step);
  };
  timer = requestAnimationFrame(step);
  const move = x => { y = x.clientY; };
  grip.addEventListener('pointermove', move);
  grip.addEventListener('lostpointercapture', () => {
    cancelAnimationFrame(timer);
    grip.removeEventListener('pointermove', move);
    li.classList.remove('moving');
    const order = [...$('#items').children].map(x => product(x.dataset.id));
    if (order.some((p, i) => p !== data.products[i])) { data.products = order; changed(); }
  }, { once: true });
});
// Photos can also be dropped from a folder.
for (const type of ['dragover', 'dragleave', 'drop']) main.addEventListener(type, e => {
  const area = e.target.closest('[data-area]');
  if (!area || !e.dataTransfer.types.includes('Files')) return;
  e.preventDefault();
  area.classList.toggle('over', type === 'dragover');
  if (type === 'drop') upload(area.dataset.area, [...e.dataTransfer.files].filter(f => f.type.startsWith('image/') || /\.hei[cf]$/i.test(f.name)));
});
for (const type of ['dragover', 'drop']) addEventListener(type, e => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault(); });
addEventListener('hashchange', () => { peek(false); go(); });
addEventListener('beforeunload', e => { if (!leaving && (dirty || uploads)) e.preventDefault(); });
small.addEventListener('change', () => { if (!small.matches) { peek(false); if (data) openPreview(); } measure(); });
on.signedOut = () => {
  if ($('dialog[open]')) return;
  keepDraft();
  leaving = true;
  dialog(h`<h2>You are signed out</h2><p>${dirty ? 'Your changes are kept in this browser. Sign in and open this website again to continue.' : 'Sign in to continue.'}</p><div class="row"><a class="btn main" href="/admin/login?next=${encodeURIComponent(location.pathname)}">Sign in</a></div>`);
};

try {
  await start();
  slug = location.pathname.match(/^\/admin\/edit\/([^/]+)/)?.[1] ?? session.shop;
  asClient &&= !session.shop;
  await load();
  ({ rev, vars } = site);
  if (site.shop) {
    data = site.shop;
    saved = text(data);
    $('#preview').hidden = $('#see').hidden = false;
  }
  drawTop();
  const kept = data && readDraft();
  if (kept?.data && text(kept.data) !== saved) {
    const answer = await ask('Continue where you stopped?', `You changed this website ${when(kept.at)}, but did not save.`, [['yes', 'Continue', 'main'], ['no', 'Forget these changes', '']], { cancel: '' });
    if (answer === 'no') localStorage.removeItem(draft());
    else { ({ data, rev } = kept); recolour(); changed(); }
  }
  go();
  // On a phone the preview is made ready in the background, after the form is there.
  if (data) setTimeout(openPreview, small.matches ? 1200 : 0);
} catch (e) { main.innerHTML = h`<p class="bad">${e.message}</p><p><a class="btn" href="/admin">${session?.shop ? 'Try again' : 'Back'}</a></p>`; }
