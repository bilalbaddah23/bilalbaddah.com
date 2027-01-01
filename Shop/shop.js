// The WebBloom shop. One page that reads the shop's data (from shop.json) and shows the home page, the collection,
// products, saved items, the bag and the order message. The three looks share this file; each has its own CSS.
(() => {
'use strict';
const html = document.documentElement;
const { base, version } = html.dataset, real = 'real' in html.dataset, editing = 'edit' in html.dataset;
let D, look, byId, types, hasArabic, heroPhoto, star, top, hay;
const calm = matchMedia('(prefers-reduced-motion: reduce)'), wide = matchMedia('(min-width: 900px)');
const $ = (selector, from = document) => from.querySelector(selector);

// Every shop keeps its own bag and favourites, also when many shops share one address.
const store = {
  get(name, standard) { try { return JSON.parse(localStorage.getItem(`shop${base}${name}`)) ?? standard; } catch { return standard; } },
  set(name, value) { try { localStorage.setItem(`shop${base}${name}`, JSON.stringify(value)); } catch { /* private window */ } },
};

// ---- Words ----
const words = {
  en: {
    dir: 'ltr', other: 'العربية', otherShort: 'ع', skip: 'Skip to content', menu: 'Menu', close: 'Close', home: 'Home', shop: 'Shop all', all: 'All', types: 'Shop by type',
    fresh: 'New in', seeAll: 'See all {n}', search: 'Search', hint: 'What are you looking for?', nothing: 'Nothing found for “{q}”.', results: 'See all {n} results',
    saved: 'Saved', savedEmpty: 'Nothing saved yet. Tap the heart on a product to keep it here.', save: 'Save', unsave: 'Remove from saved',
    bag: 'Bag', bagEmpty: 'Your bag is empty.', add: 'Add to bag', added: 'Added to your bag', openBag: 'View bag', size: 'Size', color: 'Colour',
    needSize: 'Choose a size first', needColor: 'Choose a colour first', amount: 'Quantity', less: 'One less', more: 'One more', remove: 'Remove', total: 'Total',
    demo: 'demo price', demoNote: 'This is a demo price. The shop will confirm the real one.', ask: 'Ask for the price', askNote: 'plus items without a price', off: '{n}% off',
    orderWa: 'Order on WhatsApp', orderIg: 'Order on Instagram', sendWa: 'Send order on WhatsApp', sendIg: 'Send order on Instagram', askWa: 'Ask on WhatsApp', askIg: 'Ask on Instagram',
    waNote: 'WhatsApp opens with your order written for you. You pay nothing here.', igNote: 'We copy your order. Paste it in the Instagram chat. You pay nothing here.',
    yourName: 'Your name', yourArea: 'City or area', yourNote: 'Note (optional)', copied: 'Your order is copied', copiedText: 'Open the chat, press and hold the message box, then choose Paste.', openChat: 'Open Instagram chat',
    copyAgain: 'Copy again', emptyBag: 'Empty the bag', sentAsk: 'Did you send your order?', filter: 'Filter', sort: 'Sort', newest: 'Newest', low: 'Price, low to high', high: 'Price, high to low',
    upTo: 'Up to {n}', price: 'Price', sale: 'On sale', clear: 'Clear all', show: 'Show {n}', count: '{n} products', count1: '1 product', noMatch: 'No product matches these filters.',
    details: 'Details', like: 'You may also like', share: 'Share', linkCopied: 'Link copied', onInstagram: 'See this product on Instagram', photo: 'Photo {n}', zoom: 'Open photo',
    delivery: 'Delivery', payment: 'Payment', exchange: 'Exchange', hours: 'Opening hours', address: 'Address', phone: 'Phone', map: 'Open the map', contact: 'Contact', about: 'About us', follow: 'Follow us on Instagram', write: 'Write to us',
    lost: 'This page doesn’t exist', lostText: 'The product may be sold out.', soldOut: 'Sold out', soon: 'New products are coming soon.', goods: 'Products', free: 'Free', cost: 'Delivery {n}', freeFrom: 'free from {n}', number: 'Order {n}', yourPhone: 'Phone', kept: 'The shop keeps a copy of your order.', hi: 'Hi {name}! I’d like to order:', hiAsk: 'Hi {name}! I have a question about:', hiEmpty: 'Hi {name}! I have a question.',
    credit: 'Demo website made by WebBloom for {name}.', creditPrices: 'Prices marked “demo price” are examples.', by: 'in', selected: 'selected',
  },
  ar: {
    dir: 'rtl', other: 'English', otherShort: 'EN', skip: 'انتقل إلى المحتوى', menu: 'القائمة', close: 'إغلاق', home: 'الرئيسية', shop: 'كل المنتجات', all: 'الكل', types: 'تسوّق حسب النوع',
    fresh: 'وصل حديثاً', seeAll: 'عرض الكل ({n})', search: 'بحث', hint: 'عمّا تبحث؟', nothing: 'لا نتائج عن «{q}».', results: 'عرض كل النتائج ({n})',
    saved: 'المفضلة', savedEmpty: 'لا شيء محفوظ بعد. اضغط على القلب عند أي منتج لحفظه هنا.', save: 'حفظ', unsave: 'إزالة من المفضلة',
    bag: 'السلة', bagEmpty: 'سلتك فارغة.', add: 'أضف إلى السلة', added: 'أُضيف إلى سلتك', openBag: 'عرض السلة', size: 'المقاس', size2: 'الحجم', color: 'اللون',
    needSize: 'اختر المقاس أولاً', needSize2: 'اختر الحجم أولاً', needColor: 'اختر اللون أولاً', amount: 'الكمية', less: 'أقل', more: 'أكثر', remove: 'إزالة', total: 'المجموع',
    demo: 'سعر تجريبي', demoNote: 'هذا سعر تجريبي. المحل يؤكد السعر الحقيقي.', ask: 'اسأل عن السعر', askNote: 'مع منتجات بلا سعر', off: 'خصم {n}%',
    orderWa: 'اطلب عبر واتساب', orderIg: 'اطلب عبر إنستغرام', sendWa: 'أرسل الطلب عبر واتساب', sendIg: 'أرسل الطلب عبر إنستغرام', askWa: 'اسأل عبر واتساب', askIg: 'اسأل عبر إنستغرام',
    waNote: 'يفتح واتساب وطلبك مكتوب وجاهز. لا تدفع شيئاً هنا.', igNote: 'ننسخ طلبك لتلصقه في محادثة إنستغرام. لا تدفع شيئاً هنا.',
    yourName: 'الاسم', yourArea: 'المدينة أو المنطقة', yourNote: 'ملاحظة (اختياري)', copied: 'تم نسخ طلبك', copiedText: 'افتح المحادثة، اضغط مطولاً على خانة الرسالة ثم اختر لصق.', openChat: 'افتح محادثة إنستغرام',
    copyAgain: 'انسخ مجدداً', emptyBag: 'إفراغ السلة', sentAsk: 'هل أرسلت طلبك؟', filter: 'تصفية', sort: 'ترتيب', newest: 'الأحدث', low: 'السعر من الأقل إلى الأعلى', high: 'السعر من الأعلى إلى الأقل',
    upTo: 'حتى {n}', price: 'السعر', sale: 'عليها خصم', clear: 'مسح الكل', show: 'عرض {n}', count: '{n} منتجات', count1: 'منتج واحد', count2: 'منتجان', countMany: '{n} منتج', noMatch: 'لا يوجد منتج بهذه المواصفات.',
    details: 'التفاصيل', like: 'قد يعجبك أيضاً', share: 'مشاركة', linkCopied: 'تم نسخ الرابط', onInstagram: 'شاهد المنتج على إنستغرام', photo: 'صورة {n}', zoom: 'فتح الصورة',
    delivery: 'التوصيل', payment: 'الدفع', exchange: 'التبديل', hours: 'أوقات العمل', address: 'العنوان', phone: 'الهاتف', map: 'افتح الخريطة', contact: 'تواصل معنا', about: 'من نحن', follow: 'تابعنا على إنستغرام', write: 'راسلنا',
    lost: 'هذه الصفحة غير موجودة', lostText: 'ربما نفد المنتج.', soldOut: 'نفدت الكمية', soon: 'منتجات جديدة قريباً.', goods: 'المنتجات', free: 'مجاني', cost: 'التوصيل {n}', freeFrom: 'مجاني ابتداءً من {n}', number: 'طلب رقم {n}', yourPhone: 'رقم الهاتف', kept: 'يحتفظ المحل بنسخة من طلبك.', hi: 'مرحباً {name}! أود أن أطلب:', hiAsk: 'مرحباً {name}! لدي سؤال عن:', hiEmpty: 'مرحباً {name}! لدي سؤال.',
    credit: 'موقع تجريبي من WebBloom لـ {name}.', creditPrices: 'الأسعار المكتوب عندها «سعر تجريبي» هي أمثلة.', by: 'في', selected: 'محدد',
  },
};
// Everything that follows from the shop's data. The editor in the dashboard calls this again after every change.
function load(data) {
  D = { ...data, products: data.products.filter(p => !p.hidden && p.photos.length) };
  look = D.look;
  byId = new Map(data.products.map(p => [p.id, p]));
  hasArabic = D.products.filter(p => p.name_ar).length > D.products.length / 2;
  heroPhoto = D.hero ?? D.products[0]?.photos[0];
  star = D.hero && D.products.find(p => p.photos.some(f => f.src === D.hero.src));   // the product on the big photo
  // The bold look opens with a few products; the list below it goes on after those.
  top = D.products.length >= 8 ? 4 : D.products.length >= 6 ? 3 : Math.min(3, D.products.length);
  types = [...new Set(D.products.map(p => p.type).filter(Boolean))].map(type => {
    const list = D.products.filter(p => p.type === type);
    return { type, type_ar: list.find(p => p.type_ar)?.type_ar, list };
  });
  hay = null;
}
load(JSON.parse(document.getElementById('data').textContent));
let lang = hasArabic ? store.get('lang', navigator.language?.startsWith('ar') ? 'ar' : 'en') : 'en';
const t = (key, values) => (words[lang][key] ?? words.en[key]).replace(/\{(\w+)\}/g, (_, k) => values?.[k] ?? '');
// The shop's own texts: Arabic when it exists, otherwise English.
const own = (thing, key) => (lang === 'ar' && thing[key + '_ar']) || thing[key] || '';
const nameOf = p => own(p, 'name');
const together = parts => parts.filter(Boolean).join(lang === 'ar' ? '، ' : ', ');
// A text in the other language keeps its own order: "10 AM to 5 PM" on an Arabic page, not "AM to 5 PM 10".
const plainly = text => {
  const arabic = /[\u0600-\u06ff]/.test(text) && (lang === 'ar' || !/[a-z]/i.test(text));
  return arabic === (lang === 'ar') ? text : h`<span dir="${arabic ? 'rtl' : 'ltr'}">${text}</span>`;
};

// name: [colour, Arabic name]
const palette = {
  black: ['#18171b', 'أسود'], white: ['#ffffff', 'أبيض'], 'off white': ['#f5f0e6', 'أوف وايت'], cream: ['#f3e9d2', 'كريمي'], ivory: ['#f6f0dd', 'عاجي'], beige: ['#dcc8a8', 'بيج'], nude: ['#e3bfa6', 'نود'], sand: ['#d8c39c', 'رملي'], camel: ['#c0925c', 'جملي'], tan: ['#c69c6d', 'عسلي'],
  brown: ['#6b4530', 'بني'], 'dark brown': ['#43291b', 'بني غامق'], 'light brown': ['#a77b58', 'بني فاتح'], chocolate: ['#4d2c1c', 'شوكولا'], mocha: ['#7b5a48', 'موكا'], taupe: ['#8f8175', 'توب'], grey: ['#8f9095', 'رمادي'], gray: ['#8f9095', 'رمادي'], 'light grey': ['#cfd0d4', 'رمادي فاتح'], 'light gray': ['#cfd0d4', 'رمادي فاتح'], 'dark grey': ['#55575d', 'رمادي غامق'], 'dark gray': ['#55575d', 'رمادي غامق'], charcoal: ['#3b3d43', 'فحمي'],
  silver: ['#c5c8cd', 'فضي'], gold: ['#d0a84f', 'ذهبي'], 'rose gold': ['#d9a08b', 'ذهبي وردي'], champagne: ['#e5d2b2', 'شامبانيا'], copper: ['#b1673f', 'نحاسي'], navy: ['#1c2848', 'كحلي'], 'navy blue': ['#1c2848', 'كحلي'], blue: ['#2d61b9', 'أزرق'], 'light blue': ['#9fc6e9', 'أزرق فاتح'], 'baby blue': ['#b9dcf3', 'أزرق سماوي'], 'sky blue': ['#8ecbee', 'سماوي'], 'dark blue': ['#1f3564', 'أزرق غامق'], denim: ['#4d6f98', 'جينز'], cobalt: ['#1f47b8', 'أزرق كوبالت'], 'royal blue': ['#2746b4', 'أزرق ملكي'], petrol: ['#17505f', 'بترولي'],
  teal: ['#1e7a7c', 'أزرق مخضر'], turquoise: ['#45bdb8', 'فيروزي'], green: ['#2f7e50', 'أخضر'], 'dark green': ['#1d4a33', 'أخضر غامق'], 'light green': ['#a8d5a2', 'أخضر فاتح'], olive: ['#6c6e3d', 'زيتي'], khaki: ['#a9a076', 'كاكي'], mint: ['#b5e2cf', 'نعناعي'], sage: ['#a3b19b', 'أخضر رمادي'], emerald: ['#0f7a58', 'زمردي'], red: ['#c5272f', 'أحمر'], burgundy: ['#6f1729', 'خمري'], wine: ['#6a1a2f', 'خمري'], maroon: ['#651c22', 'عنابي'], berry: ['#7d1f45', 'توتي'], plum: ['#5c2a4a', 'برقوقي'], rust: ['#a4502b', 'قرميدي'], terracotta: ['#c0653f', 'تراكوتا'],
  pink: ['#f1a8c0', 'زهري'], 'dusty pink': ['#d8a9ad', 'زهري غباري'], 'dusty rose': ['#c58b8e', 'وردي غباري'], blush: ['#f0c9c4', 'زهري ناعم'], 'light pink': ['#f8d0dc', 'زهري فاتح'], 'baby pink': ['#f8d0dc', 'زهري فاتح'], 'hot pink': ['#e8478b', 'فوشيا'], fuchsia: ['#d02c83', 'فوشيا'], rose: ['#da8d98', 'وردي'], mauve: ['#aa849a', 'موف'], purple: ['#6d4194', 'بنفسجي'], lilac: ['#c5acdb', 'ليلكي'], lavender: ['#bfb2e3', 'لافندر'],
  orange: ['#ea7c2d', 'برتقالي'], coral: ['#f07c67', 'مرجاني'], peach: ['#f8bf9d', 'مشمشي'], yellow: ['#f4d14a', 'أصفر'], mustard: ['#ca9a2f', 'خردلي'], leopard: ['#b98b52', 'نمري'], multicolor: ['', 'متعدد الألوان'], multicolour: ['', 'متعدد الألوان'], multi: ['', 'متعدد الألوان'],
};
const shade = name => palette[name.toLowerCase().replace(/-/g, ' ')];
const colorName = name => (lang === 'ar' && shade(name)?.[1]) || name;
const dot = name => { const c = shade(name); return c ? h`<i class="dot${c[0] ? '' : ' many'}" style="--c:${c[0]}"></i>` : ''; };

// ---- Small helpers ----
class Html { constructor(text) { this.text = text; } toString() { return this.text; } }
const escape = text => String(text).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const piece = v => v == null || v === false || v === true ? '' : v instanceof Html ? v.text : Array.isArray(v) ? v.map(piece).join('') : escape(v);
const h = (parts, ...values) => new Html(parts.reduce((all, part, i) => all + piece(values[i - 1]) + part));

const icons = {
  menu: 'M4 8h16M4 16h16', search: 'M10.8 17.6a6.8 6.8 0 1 0 0-13.6 6.8 6.8 0 0 0 0 13.6ZM15.8 15.8 20.4 20.4', heart: 'M12 20.2S3.6 15.4 3.6 9.3A4.7 4.7 0 0 1 12 6.4a4.7 4.7 0 0 1 8.4 2.9c0 6.1-8.4 10.9-8.4 10.9Z',
  bag: 'M5.2 8.2h13.6l1 12H4.2l1-12ZM8.6 10.6V7.4a3.4 3.4 0 0 1 6.8 0v3.2', close: 'M5.6 5.6l12.8 12.8M18.4 5.6 5.6 18.4', plus: 'M12 5v14M5 12h14', minus: 'M5 12h14', arrow: 'M4.5 12h15M13.4 5.9 19.5 12l-6.1 6.1', back: 'M14.5 5.5 8 12l6.5 6.5',
  share: 'M12 15V4M7.8 7.8 12 3.6l4.2 4.2M5.4 12.6v7.2h13.2v-7.2', filter: 'M4 7h9.4M18 7h2M4 17h2M10.6 17H20M15.7 9.3a2.3 2.3 0 1 0 0-4.6 2.3 2.3 0 0 0 0 4.6ZM8.3 19.3a2.3 2.3 0 1 0 0-4.6 2.3 2.3 0 0 0 0 4.6Z', pin: 'M12 21s6.8-6 6.8-11.2a6.8 6.8 0 1 0-13.6 0C5.2 15 12 21 12 21ZM12 12.3a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z',
  clock: 'M12 20.4a8.4 8.4 0 1 0 0-16.8 8.4 8.4 0 0 0 0 16.8ZM12 7.4V12l3.2 2', phone: 'M8.6 4.2 5.2 5c-.6 7.6 6.2 14.4 13.8 13.8l.8-3.4-4.2-2-1.8 1.8a11 11 0 0 1-5-5l1.8-1.8-2-4.2Z', truck: 'M3.4 6.4h10.8v9.8H3.4zM14.2 9.6h3.6l2.8 3.2v3.4h-6.4M7.4 18.6a1.9 1.9 0 1 0 0-3.8 1.9 1.9 0 0 0 0 3.8ZM16.8 18.6a1.9 1.9 0 1 0 0-3.8 1.9 1.9 0 0 0 0 3.8Z',
  cash: 'M3.4 7h17.2v10H3.4zM12 14.6a2.6 2.6 0 1 0 0-5.2 2.6 2.6 0 0 0 0 5.2ZM6.2 9.8v4.4M17.8 9.8v4.4', swap: 'M4.4 9.2h14.2M15 5.4l3.8 3.8L15 13M19.6 15.8H5.4M9 12l-3.8 3.8L9 19.6', check: 'M5 12.6l4.6 4.6L19 7.4',
  whatsapp: 'M4 20l1.2-4.2A8.2 8.2 0 1 1 8.300 18.900L4 20ZM9.300 8.200c-.9 1.200-.5 3 1.300 4.900 1.900 1.900 3.800 2.300 5 1.400l.3-1.200-2-1-.9.9c-1-.4-1.800-1.200-2.200-2.200l.9-.9-1-2-1.400.1Z',
  facebook: 'M12.600 20.400v-7.200h-2.800V9.800h2.800V8.100c0-2.600 1.500-4.300 4.100-4.300h1.900v3.300h-1.300c-1 0-1.400.5-1.400 1.400v1.300h2.700l-.5 3.400h-2.200v7.200Z', tiktok: 'M13.400 3.800v11.500a3.100 3.100 0 1 1-3.100-3.100M13.400 3.800c.3 2.700 2.200 4.500 4.900 4.700',
  instagram: 'M8 3.8h8A4.200 4.200 0 0 1 20.200 8v8a4.200 4.200 0 0 1-4.200 4.200H8A4.200 4.200 0 0 1 3.800 16V8A4.200 4.200 0 0 1 8 3.800ZM12 15.700a3.700 3.700 0 1 0 0-7.400 3.700 3.700 0 0 0 0 7.400ZM16.700 7.300v.01',
};
const icon = (name, more = '') => h`<svg class="i ${more}" viewBox="0 0 24 24" aria-hidden="true"><path d="${icons[name]}"/></svg>`;
// In the editor: a click on this part opens its field.
const at = key => editing ? h`data-at="${key}"` : '';
const file = src => base + src.split('/').map(encodeURIComponent).join('/') + '?v=' + version;
const photo = (f, { alt = '', cls = '', first = false } = {}) => !f ? h`<i class="no-photo ${cls}"></i>` : h`<img src="${file(f.src)}" alt="${alt}" class="${cls}" ${f.w ? h`width="${f.w}" height="${f.h}"` : ''} ${first ? h`fetchpriority="high"` : h`loading="lazy"`} decoding="async">`;
const money = n => {
  const text = n.toLocaleString('en-US', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 });
  return { USD: '$' + text, EUR: '€' + text, LBP: text + ' L.L.' }[D.currency] ?? `${text} ${D.currency}`;
};
// After an Arabic word the sign would jump behind its number ("75$"): invisible marks keep "$75" together.
const sumOf = n => lang === 'ar' ? `\u200e${money(n)}\u200e` : money(n);
const off = p => p.old_price ? Math.round(100 - p.price / p.old_price * 100) : 0;
const count = n => t(n === 1 ? 'count1' : lang === 'ar' && n === 2 ? 'count2' : lang === 'ar' && (n < 1 || n % 100 > 10 || n % 100 < 3) ? 'countMany' : 'count', { n });
// The longest word of a big title, so the title can shrink until that word fits (--word in the CSS).
const word = text => h`style="--word:${Math.max(...text.split(/[\s-]+/).map(w => w.length))}"`;
const link = p => `${base}p/${p.id}`;
const typeLink = type => `${base}shop?type=${encodeURIComponent(type)}`;
// Different photos next to each other: a type shows a product that isn't already at the top of the page.
const typePhoto = x => (x.list.find(p => D.products.indexOf(p) > 3) ?? x.list.find(p => p.photos[0].src !== heroPhoto?.src) ?? x.list[0]).photos[0];

// ---- Saved items and the bag ----
let saved = store.get('saved', []).filter(id => byId.has(id));
let bag = store.get('bag', []).filter(x => byId.has(x.id) && !byId.get(x.id).sold_out);
const same = (a, b) => a.id === b.id && (a.size ?? '') === (b.size ?? '') && (a.color ?? '') === (b.color ?? '');
const inBag = () => bag.reduce((n, x) => n + x.n, 0);
function keep() {
  store.set('saved', saved);
  store.set('bag', bag);
  document.querySelectorAll('[data-count]').forEach(el => {
    const n = el.dataset.count === 'bag' ? inBag() : saved.length;
    el.textContent = n || '';
    el.hidden = !n;
  });
  document.querySelectorAll('[data-save]').forEach(el => {
    const on = saved.includes(el.dataset.save);
    el.setAttribute('aria-pressed', on);
    el.setAttribute('aria-label', `${t(on ? 'unsave' : 'save')}: ${nameOf(byId.get(el.dataset.save))}`);
  });
}

// ---- Orders ----
const place = () => D.whatsapp ? 'Wa' : 'Ig';
const chat = text => D.whatsapp ? `https://wa.me/${D.whatsapp}${text ? '?text=' + encodeURIComponent(text) : ''}` : D.instagram ? `https://ig.me/m/${D.instagram}` : '';
const worth = items => items.reduce((sum, x) => sum + (byId.get(x.id).price ?? 0) * x.n, 0);
// What delivery costs for this amount. Undefined when the shop didn't say.
const fee = sum => D.delivery_fee == null ? undefined : D.free_delivery_from != null && sum >= D.free_delivery_from ? 0 : D.delivery_fee;
const delivery = () => own(D, 'delivery') || (D.delivery_fee == null ? '' : together([t('cost', { n: D.delivery_fee ? sumOf(D.delivery_fee) : t('free') }), D.delivery_fee && D.free_delivery_from != null ? t('freeFrom', { n: sumOf(D.free_delivery_from) }) : '']));
// The same order keeps the same number, also when someone presses the button twice.
const newCode = () => Array.from(crypto.getRandomValues(new Uint8Array(5)), n => 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'[n % 31]).join('');
const codes = new Map();
const codeOf = x => { const key = [x.id, x.size, x.color].join('|'); if (!codes.has(key)) codes.set(key, newCode()); return codes.get(key); };
// The shop gets a copy of the order, so it isn't lost when the message is never sent.
function report(items, code, buyer = {}) {
  if (editing) return;
  fetch(`${base}order`, { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code, name: buyer.name, phone: buyer.phone, area: buyer.area, note: buyer.note, items }) }).catch(() => {});
}
const options = x => together([x.size && (/size$/i.test(x.size) ? sizeName(x.size) : `${sizeText([x.size])} ${sizeName(x.size)}`), x.color && colorName(x.color)]);
function orderText(items, code, buyer = {}) {
  const line = (x, i) => {
    const p = byId.get(x.id);
    const cost = p.price == null ? t('ask') : `${x.n} × ${money(p.price)}${p.price_is_demo ? ` (${t('demo')})` : ''}`;
    return [`${items.length > 1 ? i + 1 + '. ' : ''}${nameOf(p)}`, options(x), cost, location.origin + link(p)].filter(Boolean).join('\n');
  };
  const sum = worth(items), extra = sum ? fee(sum) : undefined;
  return [t('hi', { name: own(D, 'name') }), ...items.map(line),
    [extra !== undefined && `${t('delivery')}: ${extra ? sumOf(extra) : t('free')}`, sum && (items.length > 1 || extra) && `${t('total')}: ${sumOf(sum + (extra ?? 0))}`].filter(Boolean).join('\n'),
    [t('number', { n: code }), buyer.name && `${t('yourName')}: ${buyer.name}`, buyer.phone && `${t('yourPhone')}: ${buyer.phone}`, buyer.area && `${t('yourArea')}: ${buyer.area}`, buyer.note].filter(Boolean).join('\n')].filter(Boolean).join('\n\n');
}
async function copy(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* older browsers */ }
  const box = document.createElement('textarea');
  box.value = text;
  (document.querySelector('dialog[open]') ?? document.body).append(box);
  box.select();
  const done = document.execCommand('copy');
  box.remove();
  return done;
}
// WhatsApp takes the text in its link. Instagram doesn't, so the order is copied and pasted by the customer.
async function send(text) {
  if (D.whatsapp) { open(chat(text), '_blank', 'noopener'); return; }
  await copy(text);
  dialog('copied', h`<div class="note-box"><span class="round">${icon('check')}</span><h2>${t('copied')}</h2><p>${t('copiedText')}</p><pre dir="auto">${text}</pre>
    <a class="btn main" href="${chat()}" target="_blank" rel="noopener">${icon('instagram')}${t('openChat')}</a><button class="btn line" data-copy="${text}">${t('copyAgain')}</button></div>`, 'middle');
}

// ---- Dialogs ----
function dialog(id, content, kind = 'side') {
  let box = document.getElementById(id);
  if (!box) {
    box = document.createElement('dialog');
    box.id = id;
    document.body.append(box);
    box.addEventListener('click', e => { if (e.target === box) box.close(); });
    box.addEventListener('close', () => { if (!box.open) box.remove(); });
  }
  box.className = kind;
  box.innerHTML = h`<button class="tool shut" data-close aria-label="${t('close')}">${icon('close')}</button>${content}`;
  if (!box.open) box.showModal();
  return box;
}
const closeAll = () => document.querySelectorAll('dialog[open]').forEach(d => d.close());

let hush;
function toast(text, action) {
  const el = $('.toast');
  el.innerHTML = h`<span>${text}</span>${action}`;
  el.classList.add('on');
  clearTimeout(hush);
  hush = setTimeout(() => el.classList.remove('on'), 3600);
}

function openBag() {
  const buyer = store.get('buyer', {});
  const sum = worth(bag), extra = sum ? fee(sum) : undefined;
  const unknown = bag.some(x => byId.get(x.id).price == null), demo = bag.some(x => byId.get(x.id).price_is_demo);
  dialog('bag', h`<h2>${t('bag')}</h2>${bag.length ? h`<ul class="lines">${bag.map((x, i) => {
    const p = byId.get(x.id);
    return h`<li><a href="${link(p)}">${photo(p.photos[0], { alt: '' })}</a><div><a class="line-name" href="${link(p)}">${nameOf(p)}</a><p>${options(x)}</p>${price(p)}
      <div class="step"><button data-step="${i},-1" aria-label="${t('less')}">${icon('minus')}</button><output>${x.n}</output><button data-step="${i},1" aria-label="${t('more')}">${icon('plus')}</button></div></div>
      <button class="tool" data-step="${i},-99" aria-label="${t('remove')}: ${nameOf(p)}">${icon('close')}</button></li>`;
  })}</ul>
  <form class="buyer"><label>${t('yourName')}<input name="name" autocomplete="name" maxlength="60" value="${buyer.name ?? ''}"></label><label>${t('yourPhone')}<input name="phone" type="tel" dir="ltr" autocomplete="tel" maxlength="30" value="${buyer.phone ?? ''}"></label>
    <label class="full">${t('yourArea')}<input name="area" autocomplete="address-level2" maxlength="80" value="${buyer.area ?? ''}"></label>
    <label class="full">${t('yourNote')}<textarea name="note" rows="2" maxlength="400">${buyer.note ?? ''}</textarea></label></form>
  <div class="pay">${extra === undefined ? '' : h`<p class="part"><span>${t('goods')}</span><bdi>${money(sum)}</bdi></p><p class="part"><span>${t('delivery')}${extra && D.free_delivery_from != null ? h` <small>(${t('freeFrom', { n: sumOf(D.free_delivery_from) })})</small>` : ''}</span><bdi>${extra ? money(extra) : t('free')}</bdi></p>`}
    <p class="sum"><span>${t('total')}</span><strong><bdi>${sum ? money(sum + (extra ?? 0)) : t('ask')}</bdi></strong></p>${unknown && sum ? h`<p class="hint">${t('askNote')}</p>` : ''}${demo ? h`<p class="hint">${t('creditPrices')}</p>` : ''}
    ${chat() ? h`<button class="btn main" data-send>${icon(D.whatsapp ? 'whatsapp' : 'instagram')}${t('send' + place())}</button><p class="hint">${t(D.whatsapp ? 'waNote' : 'igNote')} ${t('kept')}</p>` : ''}</div>`
  : h`<div class="empty"><p>${t('bagEmpty')}</p><a class="btn main" href="${base}shop">${t('shop')}</a></div>`}`);
}

function openMenu() {
  dialog('menu', h`<nav class="menu-links"><a href="${base}">${t('home')}</a><a href="${base}shop">${t('shop')}</a>${types.map(x => h`<a href="${typeLink(x.type)}">${own(x, 'type')}</a>`)}<a href="${base}saved">${t('saved')}</a>${contactPart() ? h`<a href="${base}#contact">${t('contact')}</a>` : ''}</nav>
    ${hasArabic ? h`<button class="btn line" data-lang>${t('other')}</button>` : ''}<div class="menu-end">${contactLinks()}</div>`, 'side start');
}

const plain = text => (text ?? '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f\u0640\u064b-\u065f\u0670]/g, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي');
const find = q => {
  const all = plain(q).split(/\s+/).filter(Boolean);
  hay ??= new Map(D.products.map(p => [p.id, plain([p.name, p.name_ar, p.type, p.type_ar, p.text, p.text_ar, ...(p.colors ?? []).flatMap(c => [c, shade(c)?.[1]])].join(' '))]));
  return all.length ? D.products.filter(p => all.every(w => hay.get(p.id).includes(w))) : [];
};

function openSearch() {
  const box = dialog('search', h`<form class="search" role="search">${icon('search')}<input type="search" name="q" placeholder="${t('hint')}" aria-label="${t('search')}" autocomplete="off" enterkeyhint="search"></form><div class="found" aria-live="polite"></div>`, 'drop');
  const input = $('input', box), found = $('.found', box);
  const chips = h`<div class="chips">${types.map(x => h`<a class="chip" href="${typeLink(x.type)}">${own(x, 'type')}</a>`)}</div>`;
  found.innerHTML = chips;
  input.focus();
  input.addEventListener('input', () => {
    const q = input.value.trim(), list = find(q);
    found.innerHTML = !q ? chips : !list.length ? h`<p>${t('nothing', { q })}</p>` : h`<ul class="hits">${list.slice(0, 6).map(p => h`<li><a href="${link(p)}">${photo(p.photos[0])}<span>${nameOf(p)}</span>${price(p)}</a></li>`)}</ul>${list.length > 6 ? h`<a class="more" href="${base}shop?q=${encodeURIComponent(q)}">${t('results', { n: list.length })}</a>` : ''}`;
  });
  // Escape would only empty the field; people expect it to close the search.
  input.addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); box.close(); } });
  $('form', box).addEventListener('submit', e => { e.preventDefault(); const q = input.value.trim(); if (q) go(`${base}shop?q=${encodeURIComponent(q)}`); });
}

// A product with sizes or colours asks for them first; the rest goes straight into the bag.
function quickAdd(id) {
  const p = byId.get(id);
  if (!(p.sizes?.length > 1 || p.colors?.length > 1)) return addToBag({ id, size: p.sizes?.[0], color: p.colors?.[0], n: 1 });
  dialog('pick', h`<div class="pick">${photo(p.photos[0])}<div><h2>${nameOf(p)}</h2>${price(p)}${choices(p)}<button class="btn main" data-buy="${id}">${t('add')}</button></div></div>`, 'middle');
}
function addToBag(x) {
  const known = bag.find(y => same(x, y));
  if (known) known.n = Math.min(99, known.n + x.n); else bag.unshift(x);
  keep();
  toast(t('added'), h`<button data-open="bag">${t('openBag')}</button>`);
}

// ---- Parts ----
const price = p => p.price == null ? h`<p class="price ask">${t('ask')}</p>`
  : h`<p class="price${p.old_price ? ' cut' : ''}"><bdi>${money(p.price)}</bdi>${p.old_price ? h` <s><bdi>${money(p.old_price)}</bdi></s>` : ''}${p.price_is_demo ? h` <small>${t('demo')}</small>` : ''}</p>`;
const heart = p => h`<button class="tool heart" data-save="${p.id}">${icon('heart')}</button>`;
const card = (p, first) => h`<article class="card${p.sold_out ? ' gone' : ''}"><a class="shot" href="${link(p)}" tabindex="-1" aria-hidden="true">${photo(p.photos[0], { first })}${p.photos[1] ? photo(p.photos[1], { cls: 'second' }) : ''}</a>
  ${p.sold_out ? h`<span class="tag">${t('soldOut')}</span>` : off(p) ? h`<span class="tag">${t('off', { n: off(p) })}</span>` : ''}${heart(p)}${p.sold_out ? '' : h`<button class="tool quick" data-quick="${p.id}" aria-label="${t('add')}: ${nameOf(p)}">${icon('plus')}</button>`}
  <div class="words"><h3><a href="${link(p)}">${nameOf(p)}</a></h3>${price(p)}</div></article>`;
// Fills every row of the home page, whatever the number of products (12 columns).
const rows = n => ({ 8: look === 'clean' ? [6, 3, 3, 3, 3, 4, 4, 4] : [3, 3, 3, 3, 3, 3, 3, 3], 7: [4, 4, 4, 3, 3, 3, 3], 6: [4, 4, 4, 4, 4, 4], 5: [6, 3, 3, 3, 3], 4: [3, 3, 3, 3], 3: [4, 4, 4], 2: [6, 6], 1: [6] })[n];
const shelf = list => h`<div class="grid shelf${list.length % 2 ? ' odd' : ''}">${list.map((p, i) => h`<div class="cell${rows(list.length)[i] === 6 && list.length > 4 ? ' big' : ''}" style="--span:${rows(list.length)[i]}">${card(p)}</div>`)}</div>`;
const grid = list => h`<div class="grid">${list.map((p, i) => h`<div class="cell">${card(p, i < 4)}</div>`)}</div>`;
const choices = p => h`${p.colors ? h`<fieldset class="colors" ${at('colors')}><legend>${t('color')}</legend>${p.colors.map(c => h`<label class="chip"><input type="radio" name="color-${p.id}" value="${c}" ${p.colors.length === 1 ? h`checked` : ''}>${dot(c)}${colorName(c)}</label>`)}</fieldset>` : ''}
  ${p.sizes ? h`<fieldset class="sizes" ${at('sizes')}><legend>${sizeText(p.sizes)}</legend>${p.sizes.map(s => h`<label class="chip"><input type="radio" name="size-${p.id}" value="${s}" ${p.sizes.length === 1 ? h`checked` : ''}>${sizeName(s)}</label>`)}</fieldset>` : ''}`;
const facts = () => ['delivery', 'payment', 'exchange'].map(k => ({ key: k, icon: { delivery: 'truck', payment: 'cash', exchange: 'swap' }[k], title: t(k), text: k === 'delivery' ? delivery() : own(D, k) })).filter(f => f.text);
const contactLinks = () => [
  D.whatsapp && ['whatsapp', chat(t('hiEmpty', { name: own(D, 'name') })), 'WhatsApp'], D.instagram && ['instagram', `https://www.instagram.com/${D.instagram}/`, '@' + D.instagram],
  D.facebook && ['facebook', D.facebook, 'Facebook'], D.tiktok && ['tiktok', `https://www.tiktok.com/@${D.tiktok}`, 'TikTok'], D.phone && ['phone', `tel:${D.phone.replace(/[^\d+]/g, '')}`, D.phone],
].filter(Boolean).map(([key, href, text]) => h`<a class="contact" href="${href}" ${key === 'phone' ? '' : h`target="_blank" rel="noopener"`} ${at(key)}>${icon(key)}<bdi>${text}</bdi></a>`);
// Many addresses already name the city: "El Mina, Tripoli", "Saida Souks" or "in Tyre", but not "near Bank of Beirut". Only a city that is missing is added.
const whereIs = () => {
  const all = own(D, 'address'), same = !!all && all === D.address, city = same ? D.city : own(D, 'city');   // the city in the language of the address
  const parts = (all ?? '').toLowerCase().split(/\s*[,،;؛]\s*/), names = c => c ? c.split(/\s*[,،]\s*| and | و(?=\S)/) : [];   // "Nabatieh and Saida" are two cities
  const named = c => parts.some(p => `${p} `.startsWith(`${c.toLowerCase()} `) || ` ${p} `.includes(` in ${c.toLowerCase()} `) || ` ${p} `.includes(` ب${c} `));
  const missing = [D.city, D.city_ar].some(c => c && names(c).every(named)) ? [] : names(city).filter(c => !named(c));
  return [all, ...(missing.length === names(city).length ? [city] : missing)].filter(Boolean).join(same ? ', ' : '، ');
};
const visits = () => [
  whereIs() ? { key: 'address', icon: 'pin', title: t('address'), text: whereIs(), url: D.map, link: t('map') } : null,
  own(D, 'hours') ? { key: 'hours', icon: 'clock', title: t('hours'), text: own(D, 'hours') } : null].filter(Boolean);
// A shop that is still empty has nothing to show there.
const contactPart = () => own(D, 'about') || visits().length || contactLinks().length;

// Everything on the page is written by this. The editor uses its own, which only touches what changed.
let put = (box, content) => { box.innerHTML = content; };
document.body.insertAdjacentHTML('afterbegin', '<div id="page"></div>');
function frame() {
  html.lang = lang;
  html.dir = t('dir');
  const brand = h`${D.logo ? h`<img src="${file(D.logo.src)}" alt="" width="40" height="40">` : ''}<span>${own(D, 'name')}</span>`;
  const notice = own(D, 'notice'), strip = notice || delivery();
  put($('#page'), h`<a class="skip" href="#main">${t('skip')}</a>${strip ? h`<p class="strip" ${at(notice ? 'notice' : 'delivery')}>${notice ? '' : icon('truck')}${plainly(strip)}</p>` : ''}
  <header class="top"><button class="tool burger" data-open="menu" aria-label="${t('menu')}">${icon('menu')}</button><a class="brand" href="${base}">${brand}</a>
    <nav class="links"><a href="${base}shop">${t('shop')}</a>${types.slice(0, 5).map(x => h`<a href="${typeLink(x.type)}">${own(x, 'type')}</a>`)}${contactPart() ? h`<a href="${base}#contact">${t('contact')}</a>` : ''}</nav>
    <div class="tools"><button class="tool" data-open="search" aria-label="${t('search')}">${icon('search')}</button>${hasArabic ? h`<button class="tool lang" data-lang aria-label="${t('other')}" lang="${lang === 'ar' ? 'en' : 'ar'}">${t('otherShort')}</button>` : ''}
      <a class="tool to-saved" href="${base}saved" aria-label="${t('saved')}">${icon('heart')}<b data-count="saved" hidden></b></a><button class="tool" data-open="bag" aria-label="${t('bag')}">${icon('bag')}<b data-count="bag" hidden></b></button></div></header>
  <main id="main" tabindex="-1"></main>
  <footer class="end"><p class="end-name" ${at('name')}>${own(D, 'name')}</p><nav>${contactLinks()}</nav><p class="credit">${real ? `© ${new Date().getFullYear()} ${own(D, 'name')}` : h`${t('credit', { name: own(D, 'name') })} ${D.products.some(p => p.price_is_demo) ? t('creditPrices') : ''}`}</p></footer>
  <div class="toast" role="status"></div>`);
}

// ---- Home ----
const sells = () => together([own(D, 'sells'), own(D, 'city')]);
const heroes = {
  // The name fills the width of the page, above photos that open when you point at them.
  bold() {
    const tiles = [...(D.hero ? [{ f: D.hero, p: star }] : []), ...D.products.slice(0, top).filter(p => p !== star).map(p => ({ f: p.photos[0], p }))];
    return h`<section class="hero"><h1 class="fit" aria-label="${own(D, 'name')}" ${at('name')}>${lines(own(D, 'name')).map(x => h`<span aria-hidden="true">${x}</span>`)}</h1>
      <div class="hero-line"><p ${at('tagline')}>${own(D, 'tagline') || sells()}</p>${D.products.length ? h`<a class="btn on" href="${base}shop">${t('shop')}${icon('arrow', 'turn')}</a>` : ''}</div>
      ${tiles.length ? h`<div class="rail">${tiles.map((x, i) => h`<a class="tile" href="${x.p ? link(x.p) : base + 'shop'}">${photo(x.f, { alt: x.p ? nameOf(x.p) : '', first: i < 2 })}${x.p ? h`<span class="label"><span>${nameOf(x.p)}</span>${price(x.p)}</span>` : ''}</a>`)}</div>` : ''}</section>`;
  },
  soft() {
    const more = D.products.map(p => p.photos[0]).filter(f => f.src !== heroPhoto?.src);
    return h`<section class="hero${heroPhoto ? '' : ' bare'}"><div class="hero-text"><p class="sells" ${at('sells')}>${sells()}</p><h1 ${word(own(D, 'tagline') || own(D, 'name'))} ${at('tagline')}>${own(D, 'tagline') || own(D, 'name')}</h1>${D.products.length ? h`<a class="btn main" href="${base}shop">${t('shop')}${icon('arrow', 'turn')}</a>` : ''}</div>
      ${heroPhoto ? h`<div class="cluster" aria-hidden="true" ${at('hero')}><i class="blob"></i><div class="flower">${photo(heroPhoto, { first: true })}</div>${more[0] ? h`<div class="ball">${photo(more[0], { first: true })}</div>` : ''}${more[1] ? h`<div class="arch">${photo(more[1], { first: true })}</div>` : ''}</div>` : ''}</section>`;
  },
  // The name is cut into the edge of the photo. Pointing at a type shows it in the photo.
  clean() {
    return h`<section class="hero${heroPhoto ? '' : ' bare'}">${heroPhoto ? h`<a class="hero-photo" href="${base}shop" tabindex="-1" aria-hidden="true" ${at('hero')}>${photo(heroPhoto, { first: true })}${types.length > 1 ? types.slice(0, 6).map(x => photo(typePhoto(x), { cls: 'swap' })) : ''}</a>` : ''}
      <div class="hero-text"><h1 ${word(own(D, 'name'))} ${at('name')}><span class="paper" aria-hidden="true"><i>${own(D, 'name')}</i></span><span class="ink"><i>${own(D, 'name')}</i></span></h1><p class="tagline" ${at('tagline')}>${own(D, 'tagline') || sells()}</p>${D.products.length ? h`<a class="btn main" href="${base}shop">${t('shop')}</a>` : ''}
      ${types.length > 1 ? h`<ul class="index">${types.slice(0, 6).map((x, i) => h`<li><a href="${typeLink(x.type)}" data-swap="${i}"><span>${own(x, 'type')}</span><small>${x.list.length}</small></a></li>`)}</ul>` : ''}</div></section>`;
  },
};
// Splits the name over lines for the bold look: long words get their own line, short ones share.
function lines(name) {
  const all = name.split(/\s+/), limit = wide.matches ? 17 : 9;
  if (name.length <= limit) return [name];
  const out = [];
  for (const word of all) {
    const last = out.at(-1);
    if (last && (last.length + word.length < limit || last.length < 4 || word.length < 3)) out[out.length - 1] = `${last} ${word}`; else out.push(word);
  }
  return out.length > 3 ? [out.slice(0, -2).join(' '), ...out.slice(-2)] : out;
}
function fit() {
  document.querySelectorAll('.fit span').forEach(el => {
    el.style.fontSize = '100px';
    const size = 100 * el.parentElement.clientWidth / el.getBoundingClientRect().width;
    el.style.fontSize = `${Math.min(size * .995, innerHeight * (wide.matches ? .36 : .3))}px`;
  });
  // The name at the top of a phone: smaller, on two lines and at last without the logo, before anything of it is cut off.
  const brand = $('.brand'), name = brand.lastElementChild;
  brand.className = 'brand';
  for (const step of ['long', 'longer', 'alone']) if (name.scrollWidth > name.clientWidth || name.scrollHeight > name.clientHeight * 1.4) brand.classList.add(step);
}

const typeRow = () => types.length < 2 ? '' : h`<section class="types" aria-label="${t('types')}"><h2>${t('types')}</h2><ul>${types.slice(0, 8).map(x => h`<li><a href="${typeLink(x.type)}">${photo(typePhoto(x))}<span ${word(own(x, 'type'))}>${own(x, 'type')}</span><small>${count(x.list.length)}</small></a></li>`)}</ul></section>`;
function home() {
  const start = look === 'bold' && D.products.length >= 6 ? top : 0, list = D.products.slice(start).filter(p => !start || p !== star).slice(0, 8), facts_ = facts();
  const about = own(D, 'about');
  const infos = visits(), links = contactLinks();
  return h`${heroes[look]()}
    ${look === 'soft' ? typeRow() : ''}
    ${list.length ? h`<section class="fresh"><div class="head"><h2>${t('fresh')}</h2>${D.products.length > 4 ? h`<a class="more" href="${base}shop">${t('seeAll', { n: D.products.length })}${icon('arrow', 'turn')}</a>` : ''}</div>${shelf(list)}</section>` : D.products.length ? '' : h`<section class="fresh"><p class="soon">${t('soon')}</p></section>`}
    ${look === 'soft' ? '' : typeRow()}
    ${facts_.length ? h`<section class="facts">${facts_.map(f => h`<div ${at(f.key)}>${icon(f.icon)}<h3>${f.title}</h3><p>${plainly(f.text)}</p></div>`)}</section>` : ''}
    ${contactPart() ? h`<section class="contact-us" id="contact" tabindex="-1">${about ? h`<div class="about" ${at('about')}><h2>${t('about')}</h2><p>${plainly(about)}</p></div>` : ''}
      ${infos.length || links.length ? h`<div class="visit"><h2>${t('contact')}</h2>${infos.map(f => h`<div class="info" ${at(f.key)}>${icon(f.icon)}<div><h3>${f.title}</h3><p>${plainly(f.text)}</p>${f.url ? h`<a href="${f.url}" target="_blank" rel="noopener">${f.link}</a>` : ''}</div></div>`)}<div class="contacts">${links}</div></div>` : ''}</section>` : ''}`;
}

// ---- Collection ----
const sizesOf = list => [...new Set(list.flatMap(p => p.sizes ?? []))];
const colorsOf = list => [...new Map(list.flatMap(p => p.colors ?? []).map(c => [c.toLowerCase(), c])).values()];
const letters = ['XXS', 'XS', 'S', 'M', 'L', 'XL', 'XXL', '2XL', 'XXXL', '3XL', '4XL', '5XL', '6XL'];
// Amounts and cups: Arabic has another word for that kind of size than for the size of clothes.
const cups = { mini: 'ميني', small: 'صغير', regular: 'عادي', medium: 'وسط', large: 'كبير', family: 'عائلي' }, fits = { 'one size': 'مقاس واحد', 'free size': 'مقاس واحد', standard: 'ستاندرد' };
const units = { ml: 'مل', cl: 'سنتيلتر', l: 'لتر', oz: 'أونصة', g: 'غرام', kg: 'كيلو', cm: 'سم' };
// Arabic counts in four ways: one, two, 3 to 10, and more.
const counted = { piece: ['قطعة واحدة', 'قطعتان', 'قطع', 'قطعة'], person: ['شخص واحد', 'شخصان', 'أشخاص', 'شخصاً'], month: ['شهر واحد', 'شهران', 'أشهر', 'شهراً'], year: ['سنة', 'سنتان', 'سنوات', 'سنة'] };
const spelling = {
  l: 'liter liters litre litres ل لتر', g: 'gr gram grams غ غرام', kg: 'kilo kilos كغ كلغ كيلو', ml: 'مل', piece: 'pieces pc pcs slice slices قطعة قطع', person: 'persons people شخص أشخاص', month: 'months mo شهر أشهر', year: 'years yr yrs y سنة سنوات',
};
const unitOf = new Map([...[...Object.keys(units), ...Object.keys(counted)].map(u => [u, u]), ...Object.entries(spelling).flatMap(([u, all]) => all.split(' ').map(x => [x, u]))]);
// "1.5 L" → ['1.5', 'l'], "4–14 years" → ['4–14', 'year'], "XL" and "38–44" → []
const measure = size => { const [, number, word] = /^(\d[\d.,/\s×x–-]*?)\s*(\p{L}+)\.?$/iu.exec(size) ?? [], unit = unitOf.get(word?.toLowerCase()); return unit ? [number, unit] : []; };
// "1 kg" becomes "1 كيلو" and "6 pieces" becomes "6 قطع". The rest keeps its own order, so that "38–44" doesn't turn around.
function sizeName(size) {
  if (lang !== 'ar' || /[\u0600-\u06ff]/.test(size)) return size;
  const kept = text => `\u200e${text}\u200e`, [number, unit] = measure(size), name = size.toLowerCase();
  if (!unit) return Object.hasOwn(cups, name) ? cups[name] : Object.hasOwn(fits, name) ? fits[name] : kept(size);
  if (units[unit]) return `${kept(number)} ${units[unit]}`;
  const last = +number.match(/\d*$/)[0], [one, two, few, many] = counted[unit];
  return number === '1' ? one : number === '2' ? two : `${kept(number)} ${last % 100 > 2 && last % 100 < 11 ? few : many}`;
}
const isAmount = size => Object.hasOwn(cups, size.toLowerCase()) || !['cm', 'month', 'year', undefined].includes(measure(size)[1]);
const sizeText = (sizes, key = 'size') => t(lang === 'ar' && sizes.filter(isAmount).length > sizes.length / 2 ? key + '2' : key);
// Letters, then cups, then numbers, where 1 kg is more than 250 g and 1 year more than 6 months.
const scale = { kg: 1000, l: 1000, cl: 10, month: 1 / 12 };
const rank = s => {
  const i = letters.indexOf(s.toUpperCase()), n = Object.keys(cups).indexOf(s.toLowerCase()), [a, b = 1] = s.split('/').map(parseFloat), much = a / b;
  return i >= 0 ? i - 99 : n >= 0 ? n - 9 : Number.isFinite(much) ? much * (scale[measure(s)[1]] ?? 1) : 1e6;
};
const bySize = (a, b) => rank(a) - rank(b) || a.localeCompare(b);
function choose(params) {
  const q = params.get('q') ?? '', many = key => (params.get(key) ?? '').split('|').filter(Boolean);
  const type = params.get('type') ?? '', size = many('size'), color = many('color').map(c => c.toLowerCase()), max = +params.get('max') || 0, sale = params.has('sale'), sort = params.get('sort') ?? '';
  let list = q ? find(q) : [...D.products];
  const pool = list.filter(p => !type || p.type === type);
  list = pool.filter(p => (!size.length || p.sizes?.some(s => size.includes(s))) && (!color.length || p.colors?.some(c => color.includes(c.toLowerCase()))) && (!max || p.price != null && p.price <= max) && (!sale || p.old_price));
  if (sort) list.sort((a, b) => (sort === 'low' ? 1 : -1) * ((a.price ?? (sort === 'low' ? 1e12 : -1)) - (b.price ?? (sort === 'low' ? 1e12 : -1))));
  return { q, type, size, color, max, sale, sort, pool, list, active: size.length + color.length + (max ? 1 : 0) + (sale ? 1 : 0) };
}
function filters(c) {
  const sizes = sizesOf(c.pool).sort(bySize), colors = colorsOf(c.pool), prices = c.pool.map(p => p.price).filter(n => n != null), low = Math.min(...prices), high = Math.max(...prices);
  const step = high > 5000 ? 10000 : high > 200 ? 10 : 1, top = Math.ceil(high / step) * step, bottom = Math.floor(low / step) * step;
  return h`<form class="filters">${sizes.length > 1 ? h`<fieldset><legend>${sizeText(sizes)}</legend><div class="chips">${sizes.map(s => h`<label class="chip"><input type="checkbox" name="size" value="${s}" ${c.size.includes(s) ? h`checked` : ''}>${sizeName(s)}</label>`)}</div></fieldset>` : ''}
    ${colors.length > 1 ? h`<fieldset><legend>${t('color')}</legend><div class="chips">${colors.map(x => h`<label class="chip"><input type="checkbox" name="color" value="${x}" ${c.color.includes(x.toLowerCase()) ? h`checked` : ''}>${dot(x)}${colorName(x)}</label>`)}</div></fieldset>` : ''}
    ${top > bottom ? h`<fieldset><legend>${t('price')}</legend><label class="range"><output>${t('upTo', { n: sumOf(c.max || top) })}</output><input type="range" name="max" min="${bottom + step}" max="${top}" step="${step}" value="${c.max || top}" aria-label="${t('price')}"></label></fieldset>` : ''}
    ${c.pool.some(p => p.old_price) && c.pool.some(p => !p.old_price) ? h`<label class="check"><input type="checkbox" name="sale" ${c.sale ? h`checked` : ''}>${t('sale')}</label>` : ''}
    ${c.active ? h`<button type="button" class="more" data-clear>${t('clear')}</button>` : ''}</form>`;
}
const query = (params, change) => {
  const next = new URLSearchParams(params);
  for (const [key, value] of Object.entries(change)) if (value) next.set(key, value); else next.delete(key);
  const text = next.toString();
  return `${base}shop${text ? '?' + text : ''}`;
};
function collection(params) {
  const c = choose(params);
  const title = c.q ? `“${c.q}”` : c.type ? own(types.find(x => x.type === c.type) ?? { type: c.type }, 'type') : t('shop');
  const side = filters(c), hasFilters = String(side).includes('<fieldset') || String(side).includes('type="checkbox"');
  return h`<section class="collection"><div class="head"><h1>${title}</h1><p>${count(c.list.length)}</p></div>
    <div class="bar">${types.length > 1 ? h`<nav class="chips" aria-label="${t('types')}"><a class="chip" href="${query(params, { type: '' })}" ${c.type ? '' : h`aria-current="true"`}>${t('all')}</a>${types.map(x => h`<a class="chip" href="${query(params, { type: x.type, size: '', color: '', max: '' })}" ${c.type === x.type ? h`aria-current="true"` : ''}>${own(x, 'type')}</a>`)}</nav>` : ''}
      <div class="bar-end">${hasFilters ? h`<button class="btn line small only-small" data-open="filters">${icon('filter')}${t('filter')}${c.active ? h`<b>${c.active}</b>` : ''}</button>` : ''}
      <label class="sort"><span>${t('sort')}</span><select name="sort"><option value="">${t('newest')}</option><option value="low" ${c.sort === 'low' ? h`selected` : ''}>${t('low')}</option><option value="high" ${c.sort === 'high' ? h`selected` : ''}>${t('high')}</option></select></label></div></div>
    <div class="shop-body${hasFilters ? '' : ' plain'}">${hasFilters ? h`<aside aria-label="${t('filter')}">${side}</aside>` : ''}${c.list.length ? grid(c.list) : D.products.length ? h`<div class="empty"><p>${t('noMatch')}</p><a class="btn line" href="${base}shop">${t('clear')}</a></div>` : h`<div class="empty"><p>${t('soon')}</p></div>`}</div></section>`;
}
function openFilters() {
  const c = choose(now().params);
  dialog('filters', h`<h2>${t('filter')}</h2>${filters(c)}<button class="btn main" data-close>${t('show', { n: count(c.list.length) })}</button>`, 'bottom');
}
function filterChanged(form) {
  const data = new FormData(form), range = form.elements.max;
  const change = { size: data.getAll('size').join('|'), color: data.getAll('color').join('|'), sale: data.has('sale') ? '1' : '', max: range && +range.value < +range.max ? range.value : '' };
  const inside = form.closest('dialog');
  go(query(now().params, change), { replace: true, stay: true, keepDialogs: !!inside });
  if (inside) openFilters();
}

// ---- Product ----
const buy = p => p.sold_out ? h`<button class="btn main" disabled>${t('soldOut')}</button>` : h`<button class="btn main" data-buy="${p.id}">${t('add')}</button>`;
function productPage(p) {
  const text = own(p, 'text'), note = facts(), several = p.photos.length > 1, x = types.find(y => y.type === p.type);
  const like = [...D.products.filter(o => o !== p && o.type === p.type), ...D.products.filter(o => o !== p && o.type !== p.type)].slice(0, 4);
  return h`<section class="product"><div class="gallery" ${at('photos')}><div class="slides" tabindex="0" aria-label="${nameOf(p)}">${p.photos.length ? '' : photo()}${p.photos.map((f, i) => h`<button data-zoom="${i}" aria-label="${t('zoom')} ${i + 1}">${photo(f, { alt: `${nameOf(p)}, ${t('photo', { n: i + 1 })}`, first: !i })}</button>`)}</div>
      ${several ? h`<div class="thumbs">${p.photos.map((f, i) => h`<button data-slide="${i}" aria-label="${t('photo', { n: i + 1 })}" ${i ? '' : h`aria-current="true"`}>${photo(f)}</button>`)}</div>` : ''}</div>
    <div class="buy"><nav class="crumbs" ${at('type')}><a href="${base}shop">${t('shop')}</a>${x ? h`<a href="${typeLink(x.type)}">${own(x, 'type')}</a>` : ''}</nav>
      <h1 ${at('name')}>${nameOf(p)}</h1><div class="cost" ${at('price')}>${price(p)}${off(p) ? h`<span class="tag">${t('off', { n: off(p) })}</span>` : ''}</div>${p.price_is_demo ? h`<p class="hint">${t('demoNote')}</p>` : ''}
      ${p.sold_out ? '' : choices(p)}
      <div class="act">${buy(p)}<button class="tool heart" data-save="${p.id}">${icon('heart')}</button><button class="tool" data-share aria-label="${t('share')}">${icon('share')}</button></div>
      ${chat() ? h`<button class="btn line" ${p.sold_out ? h`data-question="${p.id}"` : h`data-direct="${p.id}"`}>${icon(D.whatsapp ? 'whatsapp' : 'instagram')}${t((p.sold_out ? 'ask' : 'order') + place())}</button>` : ''}
      ${text ? h`<p class="about-product" ${at('text')}>${plainly(text)}</p>` : ''}
      ${note.length ? h`<dl class="terms">${note.map(f => h`<div><dt>${icon(f.icon)}${f.title}</dt><dd>${plainly(f.text)}</dd></div>`)}</dl>` : ''}
      ${p.post ? h`<a class="more" href="${p.post}" target="_blank" rel="noopener">${icon('instagram')}${t('onInstagram')}</a>` : ''}
      <div class="dock"><div><p>${nameOf(p)}</p>${price(p)}</div>${buy(p)}</div></div></section>
    ${like.length ? h`<section class="fresh like"><div class="head"><h2>${t('like')}</h2></div>${grid(like)}</section>` : ''}`;
}
// Reads the chosen size and colour next to a button. Says what is missing instead of guessing.
function chosen(button) {
  const id = button.dataset.buy ?? button.dataset.direct, p = byId.get(id), area = button.closest('.buy, .pick');
  const x = { id, n: 1, size: $('.sizes :checked', area)?.value, color: $('.colors :checked', area)?.value };
  const missing = p.colors && !x.color ? 'color' : p.sizes && !x.size ? 'size' : '';
  if (!missing) return x;
  const box = $(missing === 'size' ? '.sizes' : '.colors', area);
  box.classList.remove('ask'); void box.offsetWidth; box.classList.add('ask');
  box.scrollIntoView({ block: 'nearest', behavior: calm.matches ? 'auto' : 'smooth' });
  $('input', box).focus({ preventScroll: true });
  toast(missing === 'size' ? sizeText(p.sizes, 'needSize') : t('needColor'));
  return null;
}
function zoom(p, i) {
  const box = dialog('zoom', h`<div class="big-slides">${p.photos.map((f, n) => h`<div>${photo(f, { alt: `${nameOf(p)}, ${t('photo', { n: n + 1 })}` })}</div>`)}</div>`, 'full');
  const slide = $('.big-slides', box).children[i];
  slide.scrollIntoView({ inline: 'start', block: 'nearest', behavior: 'instant' });
}

const savedPage = () => { const list = saved.map(id => byId.get(id)); return h`<section class="collection"><div class="head"><h1>${t('saved')}</h1>${list.length ? h`<p>${count(list.length)}</p>` : ''}</div>${list.length ? grid(list) : h`<div class="empty">${icon('heart')}<p>${t('savedEmpty')}</p><a class="btn main" href="${base}shop">${t('shop')}</a></div>`}</section>`; };
const lostPage = () => h`<section class="collection"><div class="empty"><h1>${t('lost')}</h1><p>${t('lostText')}</p><a class="btn main" href="${base}shop">${t('shop')}</a></div></section>`;

// ---- Going from page to page ----
const now = () => { const url = new URL(location.href); return { path: decodeURIComponent(url.pathname.slice(base.length)).replace(/\/$/, ''), params: url.searchParams, hash: url.hash }; };
function show() {
  const { path, params } = now(), p = path.startsWith('p/') ? byId.get(path.slice(2)) : null;
  const page = path === '' ? home() : path === 'shop' ? collection(params) : path === 'saved' ? savedPage() : p ? productPage(p) : lostPage();
  const main = $('main');
  put(main, page);
  main.dataset.page = path.split('/')[0] || 'home';
  const type = path === 'shop' && params.get('type');
  document.title = [p ? nameOf(p) : path === 'shop' ? (type ? own(types.find(x => x.type === type) ?? { type }, 'type') : t('shop')) : path === 'saved' ? t('saved') : path ? t('lost') : '', own(D, 'name')].filter(Boolean).join(' | ');
  document.querySelectorAll('.links a').forEach(a => { const u = new URL(a.href); a.toggleAttribute('aria-current', !u.hash && u.pathname + u.search === location.pathname + location.search); });
  keep();
  fit();
  watch();
}
function go(href, { replace = false, stay = false, keepDialogs = false, from = null } = {}) {
  if (!keepDialogs) closeAll();
  replace ||= editing;   // the Back button belongs to the dashboard there
  if (!replace) history.replaceState({ y: scrollY }, '');
  history[replace ? 'replaceState' : 'pushState']({ y: 0 }, '', href);
  const change = () => {
    show();
    if (stay) return;
    const target = location.hash && document.getElementById(location.hash.slice(1));
    if (target) target.scrollIntoView(); else scrollTo({ top: 0, behavior: 'instant' });
    if (!editing) $('main').focus({ preventScroll: true });
  };
  if (stay || editing || calm.matches || !document.startViewTransition) { change(); return; }
  // The photo you tap grows into the photo of the product page.
  const shot = from?.querySelector('img');
  if (shot && href.includes('/p/')) shot.style.viewTransitionName = 'photo';
  document.startViewTransition(() => { change(); const big = shot && $('.slides img'); if (big) { big.style.viewTransitionName = 'photo'; setTimeout(() => big.style.viewTransitionName = '', 600); } });
}
addEventListener('popstate', e => { closeAll(); show(); scrollTo({ top: e.state?.y ?? 0, behavior: 'instant' }); });

// Marks the photo that is in view, and lets sections appear while scrolling.
let seen, slideWatch, dockWatch;
function watch() {
  seen?.disconnect(); slideWatch?.disconnect(); dockWatch?.disconnect();
  const act = $('.act'), dock = $('.dock');
  document.body.classList.toggle('docked', !!dock);
  if (dock) { dockWatch = new IntersectionObserver(([x]) => dock.classList.toggle('off', x.isIntersecting)); dockWatch.observe(act); }
  if (!calm.matches && !editing) {
    seen = new IntersectionObserver(list => list.forEach(x => { if (x.isIntersecting) { x.target.classList.remove('wait'); seen.unobserve(x.target); } }), { rootMargin: '0px 0px -8% 0px' });
    document.querySelectorAll('main[data-page=home] .shelf .cell, .types li, .facts > div').forEach(el => { if (el.getBoundingClientRect().top > innerHeight) { el.classList.add('wait'); seen.observe(el); } });
  }
  const slides = $('.slides');
  if (slides && slides.children.length > 1) {
    slideWatch = new IntersectionObserver(list => list.forEach(x => { if (x.isIntersecting) { const i = [...slides.children].indexOf(x.target); document.querySelectorAll('.thumbs button').forEach((b, n) => b.toggleAttribute('aria-current', n === i)); } }), { root: slides, threshold: .6 });
    [...slides.children].forEach(el => slideWatch.observe(el));
  }
}

document.addEventListener('click', e => {
  const el = e.target.closest('a,button');
  if (!el) return;
  const d = el.dataset;
  if (el.tagName === 'A') {
    const url = new URL(el.href, location.href);
    if (el.target || e.ctrlKey || e.metaKey || e.shiftKey || e.button || url.origin !== location.origin || !url.pathname.startsWith(base)) return;
    if (el.getAttribute('href') === '#main') return;
    e.preventDefault();
    go(url.pathname + url.search + url.hash, { from: el.classList.contains('shot') || el.classList.contains('tile') ? el : el.closest('.card')?.querySelector('.shot') });
  }
  else if ('close' in d) el.closest('dialog').close();
  else if (d.open) ({ menu: openMenu, search: openSearch, bag: openBag, filters: openFilters })[d.open]();
  else if ('lang' in d) { lang = lang === 'ar' ? 'en' : 'ar'; store.set('lang', lang); closeAll(); const y = scrollY; frame(); show(); scrollTo({ top: y, behavior: 'instant' }); }
  else if (d.save) {
    const on = saved.includes(d.save);
    saved = on ? saved.filter(id => id !== d.save) : [d.save, ...saved];
    if (on && now().path === 'saved') show(); else keep();
  }
  else if (d.quick) quickAdd(d.quick);
  else if (d.buy) { const x = chosen(el); if (x) { el.closest('dialog')?.close(); addToBag(x); } }
  else if (d.direct) { const x = chosen(el); if (x) { send(orderText([x], codeOf(x))); report([x], codeOf(x)); } }
  else if (d.question) send(`${t('hiAsk', { name: own(D, 'name') })}\n${nameOf(byId.get(d.question))}\n${location.origin + link(byId.get(d.question))}`);
  else if (d.step) {
    const [i, by] = d.step.split(',').map(Number);
    bag[i].n = Math.min(99, bag[i].n + by);
    if (bag[i].n < 1) bag.splice(i, 1);
    keep(); openBag();
  }
  else if ('send' in d) {
    const buyer = Object.fromEntries(new FormData($('#bag form')));
    store.set('buyer', { ...buyer, note: '' });
    const code = store.get('code', '') || newCode();
    store.set('code', code);
    send(orderText(bag, code, buyer));
    report(bag, code, buyer);
    toast(t('sentAsk'), h`<button data-empty>${t('emptyBag')}</button>`);
  }
  else if ('empty' in d) { bag = []; store.set('code', ''); keep(); closeAll(); $('.toast').classList.remove('on'); }
  else if ('clear' in d) { const inside = el.closest('dialog'); go(query(now().params, { size: '', color: '', max: '', sale: '' }), { replace: true, stay: true, keepDialogs: !!inside }); if (inside) openFilters(); }
  else if (d.copy) copy(d.copy).then(() => { el.textContent = t('copied'); });
  else if (d.slide) { const s = $('.slides'); s.scrollTo({ left: s.children[d.slide].offsetLeft - s.children[0].offsetLeft, behavior: calm.matches ? 'auto' : 'smooth' }); }
  else if (d.zoom) zoom(byId.get(now().path.slice(2)), +d.zoom);
  else if ('share' in d) {
    const url = location.origin + location.pathname;
    if (navigator.share) navigator.share({ title: document.title, url }).catch(() => {}); else copy(url).then(() => toast(t('linkCopied')));
  }
});
document.addEventListener('change', e => {
  if (e.target.name === 'sort') go(query(now().params, { sort: e.target.value }), { replace: true, stay: true });
  else if (e.target.closest('.filters')) filterChanged(e.target.closest('.filters'));
});
document.addEventListener('input', e => { if (e.target.type === 'range') e.target.previousElementSibling.textContent = t('upTo', { n: sumOf(+e.target.value) }); });
document.addEventListener('submit', e => { if (e.target.matches('.buyer,.filters')) e.preventDefault(); });
// Clean look: the photo follows the type you point at.
const swap = e => { if (look !== 'clean') return; const el = e.target.closest?.('[data-swap]'); document.querySelectorAll('.swap').forEach((f, i) => f.classList.toggle('on', !!el && i === +el.dataset.swap)); };
document.addEventListener('mouseover', swap);
document.addEventListener('focusin', swap);

addEventListener('resize', fit);
wide.addEventListener('change', () => { if (now().path === '') show(); });
history.scrollRestoration = 'manual';
frame();
show();
document.fonts?.ready.then(fit);
if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
if (editing) window.editor({
  use(writer) { put = writer; }, update(data, language) { load(data); lang = language; frame(); show(); }, go: path => go(base + path), path: () => now().path,
  colours: Object.entries(palette).map(([name, [colour]]) => [name, colour]),
});
})();
