import { CARDS, CATEGORIES, CURRENCIES, MERCHANTS, ROTATING_CATS } from './data.js';
import { rank, catLabel, trim, whatIf, myCards, quarterKey, currencyLabel } from './engine.js';
import * as store from './store.js';
import { BANKS, parseOffers, mergeOffers, offersFor, expiringSoon, daysLeft, todayStr, isLive, norm } from './offers.js';

// Refuse to run inside a frame (clickjacking guard; meta CSP can't set frame-ancestors).
if (window.top !== window.self) { document.documentElement.replaceChildren(); throw new Error('framed'); }

const state = store.load();
const ui = { tab: 'shop', cat: null, merchant: null, abroad: false, query: '', nearMsg: '', setup: false, tour: 0 };
const persist = () => store.save(state);
const S = state.settings;
if (myCards(S).length && !state.tourSeen) ui.tour = 1;

// Safe element builder: text is always set with textContent, never parsed as HTML.
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) { if (typeof v !== 'function') throw new TypeError(`${k} must be a function`); el.addEventListener(k.slice(2), v); }
    else if (k === 'class') el.className = v;
    else if (k in el && k !== 'list') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid == null || kid === false) continue;
    el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return el;
}

const money = n => `$${Number(n).toLocaleString(undefined, { maximumFractionDigits: n % 1 ? 2 : 0 })}`;
const num = (v, lo, hi) => { const x = parseFloat(v); return Number.isFinite(x) && x >= lo && x <= hi ? x : null; };
const clean = (s, max) => String(s || '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, max);

// ---------- Shop (home screen) ----------
const QUICK = ['grocery', 'gas', 'dining', 'amazon', 'online_shopping', 'drugstore', '_travel', 'other'];
const TRAVEL = ['united', 'airfare', 'hotel', 'car_rental', 'transit', 'inflight', 'travel', 'chase_travel', 'citi_travel', 'c1_travel', 'amex_travel'];
const catById = id => CATEGORIES.find(c => c.id === id);
const ISSUER_BANK = { Chase: 'chase', Citi: 'citi', 'Capital One': 'capitalone', PNC: 'pnc', 'American Express': 'amex', 'Bank of America': 'bofa', 'Wells Fargo': 'wellsfargo' };
const locked = () => !myCards(S).length;

function findMerchant(q) {
  const s = q.trim().toLowerCase();
  if (!s) return null;
  return MERCHANTS.find(m => m.name.toLowerCase() === s) || MERCHANTS.find(m => m.name.toLowerCase().startsWith(s)) || null;
}

function viewShop() {
  if (ui.cat) return viewAnswer();
  const off = locked();
  const sugg = h('div', { class: 'sugg', role: 'listbox' });
  const input = h('input', {
    type: 'search', class: 'bigsearch', placeholder: off ? 'Set up your cards first' : 'Type a store, e.g. Costco', value: ui.query, autocomplete: 'off',
    'aria-label': 'Store name', disabled: off,
    oninput: e => { ui.query = e.target.value; ui.unknown = false; fillSuggestions(sugg, ui.query); },
    onkeydown: e => { if (e.key === 'Enter') { e.preventDefault(); const list = matches(ui.query); if (list.length) pickMatch(list[0]); else if (ui.query.trim()) { ui.unknown = true; render(); } } },
  });
  fillSuggestions(sugg, ui.query);
  const catBtn = id => {
    if (id === '_travel') return h('button', { class: 'tile' + (ui.travelOpen ? ' on' : ''), disabled: off, 'aria-expanded': String(!!ui.travelOpen),
      onclick: () => { ui.travelOpen = !ui.travelOpen; render(); } }, h('span', { class: 'ico' }, '✈️'), h('span', {}, 'Travel'));
    const c = catById(id);
    return h('button', { class: 'tile', disabled: off, onclick: () => pickCategory(id) },
      h('span', { class: 'ico' }, c.icon), h('span', {}, id === 'other' ? 'Anything else' : c.label));
  };
  const rest = CATEGORIES.filter(c => !QUICK.includes(c.id) && !TRAVEL.includes(c.id));
  return h('section', { class: 'shop' + (off ? ' locked' : '') },
    h('h2', { class: 'ask' }, 'Where are you shopping?'),
    h('div', { class: 'searchrow' }, input, sugg),
    off ? h('div', { class: 'setupbox' },
      h('button', { class: 'btn primary big', onclick: () => { ui.setup = true; render(); toTop(); } }, '🔒 Set up your cards'),
      h('p', { class: 'small muted' }, 'Pick the cards you carry (about a minute). Already set up on your computer? ',
        h('a', { href: 'sync.html' }, 'Get them from your Google Sheet'), '.')) : null,
    ui.unknown ? h('p', { class: 'warn small' }, `"${clean(ui.query, 60)}" isn't in the list. Tap the kind of store it is:`) : null,
    !off && state.stores.length ? h('div', { class: 'row' }, h('button', { class: 'btn', onclick: nearMe }, '📍 Use my location')) : null,
    ui.nearMsg ? h('p', { class: 'hint', role: 'status' }, ui.nearMsg) : null,
    !off && state.recent.length && !ui.unknown ? h('div', {}, h('div', { class: 'label' }, 'Recent'),
      h('div', { class: 'chips' }, state.recent.map(r => h('button', { class: 'chip', onclick: () => pickRecent(r) }, r.name)))) : null,
    h('div', { class: 'label' }, ui.unknown ? 'What kind of store?' : 'Or tap a category'),
    h('div', { class: 'tiles quick' }, QUICK.map(catBtn)),
    ui.travelOpen ? h('div', { class: 'tiles sub' }, TRAVEL.map(id => { const c = catById(id);
      return h('button', { class: 'tile', disabled: off, onclick: () => pickCategory(id) }, h('span', { class: 'ico' }, c.icon), h('span', {}, c.label)); })) : null,
    h('details', { class: 'more', open: ui.moreOpen || null, ontoggle: e => { ui.moreOpen = e.target.open; } },
      h('summary', {}, 'More categories'),
      h('div', { class: 'tiles sub' }, rest.map(c => h('button', { class: 'tile', disabled: off, onclick: () => pickCategory(c.id) }, h('span', { class: 'ico' }, c.icon), h('span', {}, c.label))))),
    !off ? h('label', { class: 'switch' },
      h('input', { type: 'checkbox', checked: ui.abroad, onchange: e => { ui.abroad = e.target.checked; render(); } }),
      h('span', {}, 'I\'m outside the US (skip cards with foreign fees)')) : null,
    !off ? rotatingReminder() : null);
}

function pickCategory(id) {
  if (ui.unknown && ui.query.trim()) { ui.merchant = { name: clean(ui.query, 60), cat: id, networks: null, note: '' }; addRecent(ui.merchant.name, id); }
  else { ui.merchant = null; ui.query = ''; }
  ui.unknown = false; ui.travelOpen = false; ui.cat = id; render(); toTop();
}

function addRecent(name, cat) {
  const n = clean(name, 60);
  if (!n || !catById(cat)) return;
  state.recent = [{ name: n, cat }, ...state.recent.filter(r => r.name.toLowerCase() !== n.toLowerCase())].slice(0, 8);
  persist();
}

function pickRecent(r) {
  const s = state.stores.find(x => x.name.toLowerCase() === r.name.toLowerCase());
  if (s) return pickStore(s);
  const m = findMerchant(r.name);
  if (m && m.name.toLowerCase() === r.name.toLowerCase()) return pickMerchant(m);
  ui.merchant = { name: r.name, cat: r.cat, networks: null, note: '' }; ui.cat = r.cat; ui.query = ''; addRecent(r.name, r.cat); render(); toTop();
}

function clearPick() { ui.cat = null; ui.merchant = null; ui.query = ''; ui.unknown = false; ui.nearMsg = ''; ui.saveMsg = ''; ui.allOpen = false; render(); toTop(); }

function matches(q) {
  const s = q.trim().toLowerCase();
  if (!s) return [];
  const saved = state.stores.filter(x => x.name.toLowerCase().includes(s)).map(x => ({ kind: 'saved', name: x.name, cat: x.cat, store: x }));
  const known = MERCHANTS.filter(m => m.name.toLowerCase().includes(s))
    .sort((a, b) => a.name.toLowerCase().startsWith(s) === b.name.toLowerCase().startsWith(s) ? 0 : a.name.toLowerCase().startsWith(s) ? -1 : 1)
    .map(m => ({ kind: 'merchant', name: m.name, cat: m.cat, merchant: m }));
  return [...saved, ...known].slice(0, 6);
}

function fillSuggestions(box, q) {
  const list = matches(q);
  box.replaceChildren(...list.map(x => h('button', { class: 'sugg-item', role: 'option', onclick: () => pickMatch(x) },
    h('span', {}, x.kind === 'saved' ? `⭐ ${x.name}` : x.name), h('span', { class: 'muted small' }, catLabel(x.cat)))));
}

function pickMatch(x) { if (x.kind === 'saved') pickStore(x.store); else pickMerchant(x.merchant); }

function rotatingReminder() {
  const q = quarterKey();
  const due = myCards(S).filter(c => c.rules.some(r => r.rotating) && S.rotating[c.id]?.q !== q);
  if (!due.length) return null;
  return h('p', { class: 'warn small' }, `Set this quarter's 5% categories in My cards: ${due.map(c => c.name).join(', ')}`);
}

function pickMerchant(m) { ui.merchant = m; ui.cat = m.cat; ui.query = ''; ui.nearMsg = ''; ui.unknown = false; addRecent(m.name, m.cat); render(); toTop(); }

const rateTxt = (card, rate) => `${trim(rate)}${card.currency === 'cash' ? '%' : 'X'}`;

function viewAnswer() {
  const { ranked, excluded } = rank(ui.cat, { abroad: ui.abroad, merchant: ui.merchant }, S);
  const [best, ...rest] = ranked;
  const name = ui.merchant?.name;
  const deals = name ? offersFor(name, state.offers) : [];
  const bestBank = best ? ISSUER_BANK[best.card.issuer] : null;
  const onBest = deals.filter(o => o.bank === bestBank);
  const elsewhere = deals.filter(o => o.bank !== bestBank);
  const saved = name && state.stores.some(s => s.name.toLowerCase() === name.toLowerCase());
  const shown = ui.allOpen ? rest : rest.slice(0, 2);
  return h('section', { class: 'answer' },
    h('div', { class: 'selected' },
      h('div', {}, h('div', { class: 'label' }, name ? 'You\'re at' : 'Buying'),
        h('div', { class: 'sel-name' }, name || `${catById(ui.cat)?.icon || ''} ${catLabel(ui.cat)}`),
        name ? h('div', { class: 'small muted' }, `Counts as ${catLabel(ui.cat)}${ui.abroad ? ' · outside the US' : ''}`) : ui.abroad ? h('div', { class: 'small muted' }, 'Outside the US') : null),
      h('button', { class: 'btn', onclick: clearPick }, 'Change')),
    ui.merchant?.note ? h('p', { class: 'warn small' }, ui.merchant.note) : null,
    best ? h('div', { class: 'best' },
      h('div', { class: 'label' }, 'Pay with'),
      h('div', { class: 'name' }, best.card.name),
      h('div', { class: 'earn' }, `${best.earn} · about ${trim(best.cents)}¢ back per $1`),
      h('div', { class: 'why' }, best.why),
      onBest.map(o => h('div', { class: 'deal' }, `🏷️ Deal on this card: ${o.value || 'offer'}`, o.added ? ' · ✓ added' : ' · add it on the bank site first', dealEnds(o)))) : h('p', { class: 'warn' }, 'None of your cards fit here.'),
    best?.capped ? h('p', { class: 'muted small' }, 'This bonus has a yearly spending cap. Once you hit it, use the next card.') : null,
    elsewhere.length ? h('div', { class: 'card offers' },
      h('h3', {}, `🏷️ Deals here on your other cards`),
      h('ul', { class: 'list' }, elsewhere.map(viewOfferItem)),
      h('p', { class: 'muted small' }, 'A deal only pays on its own card, once added. A big one can beat the card above.')) : null,
    name && state.offers.length && !deals.length ? h('p', { class: 'muted small' }, `No saved card deals at ${name}.`) : null,
    rest.length ? h('div', { class: 'card' }, h('h3', {}, 'Next best'),
      h('ol', { class: 'rest', start: 2 }, shown.map(r => h('li', {}, h('b', {}, r.card.name), ` · ${trim(r.cents)}¢ · `, h('span', { class: 'muted small' }, r.why)))),
      rest.length > 2 ? h('button', { class: 'link', onclick: () => { ui.allOpen = !ui.allOpen; render(); } }, ui.allOpen ? 'Show less' : `Show all ${ranked.length} cards`) : null,
      ui.allOpen && excluded.length ? h('p', { class: 'muted small' }, 'Skipped: ', excluded.map(x => `${x.card.name} (${x.why})`).join('; ')) : null) : null,
    name && !saved ? h('div', { class: 'row' }, h('button', { class: 'btn', onclick: () => saveHere(name, ui.cat) }, '⭐ Save this store\'s location'),
      h('span', { class: 'muted small' }, 'Next time "Use my location" finds it. Stays on this phone.')) : null,
    ui.saveMsg ? h('p', { class: ui.saveOk ? 'ok small' : 'warn small', role: 'status' }, ui.saveMsg) : null);
}

function dealEnds(o) {
  const d = daysLeft(o, todayStr());
  return d == null ? '' : d === 0 ? ' · ends today' : ` · ends in ${d} day${d === 1 ? '' : 's'}`;
}

function viewOfferItem(o) {
  const d = daysLeft(o, todayStr());
  return h('li', {},
    h('b', {}, o.value || 'Offer'), ` · ${o.merchant} · ${BANKS[o.bank]} card`,
    h('div', { class: 'small ' + (o.added ? 'ok' : 'warn') }, o.added ? '✓ Added' : 'Not added yet: add it on the bank site first'),
    h('div', { class: 'muted small' }, d == null ? 'No end date shown' : d === 0 ? 'Ends today' : `Ends ${o.expires} (${d} day${d === 1 ? '' : 's'})`));
}

// ---------- First-run setup and tour ----------
function viewSetup() {
  const have = new Set(S.mine);
  const issuers = [...new Set(CARDS.map(c => c.issuer))];
  const n = myCards(S).length;
  return h('section', { class: 'setup' },
    h('p', { class: 'label' }, 'Setup · step 1 of 2'),
    h('h2', { class: 'ask' }, 'Which cards do you carry?'),
    h('p', { class: 'muted small' }, 'Tick each one. Only the card name is saved, on this phone. Never a card number.'),
    issuers.map(iss => h('div', { class: 'card' }, h('h3', {}, iss),
      CARDS.filter(c => c.issuer === iss).map(c => h('label', { class: 'pick' },
        h('input', { type: 'checkbox', checked: have.has(c.id), onchange: e => {
          S.mine = e.target.checked ? [...new Set([...S.mine, c.id])] : S.mine.filter(x => x !== c.id); persist(); render(); } }),
        h('span', {}, c.name, h('span', { class: 'muted small' }, c.annualFee ? ` · ${money(c.annualFee)}/yr` : ' · no annual fee')))))),
    S.custom.length ? h('p', { class: 'small' }, `Custom: ${S.custom.map(c => c.name).join(', ')}`) : null,
    ui.custom ? h('div', { class: 'card' }, viewCustomForm()) : h('button', { class: 'link', onclick: () => { ui.custom = true; render(); } }, 'My card isn\'t listed'),
    h('div', { class: 'stickybar' },
      h('button', { class: 'btn primary big', disabled: !n, onclick: () => { ui.setup = false; ui.tour = state.tourSeen ? 0 : 1; ui.tab = 'shop'; render(); toTop(); } },
        n ? `Done: ${n} card${n === 1 ? '' : 's'} →` : 'Tick at least one card'),
      myCards(S).length ? null : h('button', { class: 'link', onclick: () => { ui.setup = false; render(); } }, 'Cancel')));
}

const TOUR = [
  ['🛒', 'Where are you shopping?', 'Open the app at the checkout. Type the store, or tap a category like Gas or Dining.'],
  ['💳', 'Pay with', 'You get the one card to use, how much it earns, and any deal your bank has at that store.'],
  ['🏷️', 'Deals and sync', 'The Card Rewards Chrome extension saves your bank deals on your computer. Tap ☁️ at the top to bring them to this phone. My cards has your perks and settings.'],
];

function viewTour() {
  const i = ui.tour - 1;
  const [ico, title, body] = TOUR[i];
  const end = () => { ui.tour = 0; state.tourSeen = true; persist(); render(); };
  return h('div', { class: 'overlay', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Quick tour' },
    h('div', { class: 'tour' },
      h('p', { class: 'label' }, `Quick tour · ${i + 1} of ${TOUR.length}`),
      h('div', { class: 'tour-ico' }, ico), h('h2', {}, title), h('p', {}, body),
      h('div', { class: 'row end' },
        h('button', { class: 'link', onclick: end }, 'Skip'),
        h('button', { class: 'btn primary', onclick: () => { if (i + 1 < TOUR.length) { ui.tour++; render(); } else end(); } }, i + 1 < TOUR.length ? 'Next' : 'Got it'))));
}


// ---------- Offers ----------
function viewOffers() {
  const today = todayStr();
  const live = state.offers.filter(o => isLive(o, today));
  const byBank = Object.entries(live.reduce((a, o) => ((a[o.bank] = (a[o.bank] || 0) + 1), a), {}));
  const box = h('textarea', { class: 'paste', placeholder: 'Paste the text from the extension\'s "Copy offers" button', 'aria-label': 'Paste offers', spellcheck: false, autocomplete: 'off' });
  const doImport = () => {
    const { offers, error } = parseOffers(box.value);
    if (error) { ui.offerMsg = error; ui.offerOk = false; return render(); }
    state.offers = mergeOffers(state.offers, offers); state.offersAt = today; persist();
    ui.offerMsg = `✓ Saved ${offers.length} offers.`; ui.offerOk = true; render();
  };
  const soon = expiringSoon(state.offers, 14, today);
  const resultsBox = h('div', {});
  const fill = q => {
    ui.offerQuery = q;
    const n = norm(q);
    const hits = n.length >= 2 ? live.filter(o => norm(o.merchant).includes(n)).slice(0, 50) : [];
    resultsBox.replaceChildren(...(hits.length ? [h('ul', { class: 'list' }, hits.map(viewOfferItem))] : n.length >= 2 ? [h('p', { class: 'muted small' }, 'No match.')] : []));
  };
  const search = h('input', { type: 'search', placeholder: 'Search offers, e.g. Uber', value: ui.offerQuery || '', 'aria-label': 'Search offers', autocomplete: 'off',
    oninput: e => fill(e.target.value) });
  fill(ui.offerQuery || '');
  return h('section', {},
    h('h2', {}, 'Deals from your cards'),
    live.length ? h('p', { class: 'small' }, `${live.length} offers saved`, byBank.length ? ` (${byBank.map(([b, n]) => `${BANKS[b]} ${n}`).join(', ')})` : '',
      state.offersAt ? ` · updated ${state.offersAt}` : '') : h('p', { class: 'muted small' }, 'No deals yet. On your computer, open your bank\'s offers page and use the Card Rewards extension: Scan, then Save to Sheet. Then tap ☁️ at the top of this app.'),
    live.length ? [search, resultsBox] : null,
    soon.length ? h('div', { class: 'card' }, h('h3', {}, `⏳ Ending in the next 2 weeks (${soon.length})`), h('ul', { class: 'list' }, soon.slice(0, 40).map(viewOfferItem))) : null,
    h('details', { class: 'card' },
      h('summary', {}, 'Or paste offers copied from the extension'),
      h('p', { class: 'muted small' }, 'A new paste replaces that bank\'s saved offers. Kept on this device only.'),
      box, h('div', { class: 'row' }, h('button', { class: 'btn', onclick: doImport }, 'Save offers')),
      ui.offerMsg ? h('p', { class: ui.offerOk ? 'ok small' : 'warn small', role: 'status' }, ui.offerMsg) : null),
    state.offers.length ? h('button', { class: 'btn danger', onclick: () => { if (confirmReset()) { state.offers = []; state.offersAt = null; ui.offerMsg = ''; persist(); render(); } } }, 'Clear saved offers') : null);
}

// Saved stores: coordinates stay on this phone only.

// Saved stores: coordinates stay on this phone only.
function viewSavedStores() {
  if (!state.stores.length) return h('p', { class: 'muted small' }, 'No saved stores. At a store you visit often, pick it on Shop and tap "Save this store\'s location".');
  return h('ul', { class: 'list' }, state.stores.map(s =>
    h('li', {}, `${s.name} · ${catLabel(s.cat)} `,
      h('button', { class: 'x', 'aria-label': `Delete ${s.name}`, onclick: () => { state.stores = state.stores.filter(x => x.id !== s.id); persist(); render(); } }, '✕'))));
}

function pickStore(s) {
  const m = findMerchant(s.name);
  ui.merchant = m && m.name.toLowerCase() === s.name.toLowerCase() ? m : { name: s.name, cat: s.cat, networks: null, note: '' };
  ui.cat = s.cat; ui.query = ''; ui.unknown = false; addRecent(s.name, s.cat); render(); toTop();
}

function getPos() {
  return new Promise((resolve, reject) => {
    if (!('geolocation' in navigator)) return reject(new Error('Location not available on this device.'));
    navigator.geolocation.getCurrentPosition(p => resolve(p.coords), reject, { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 });
  });
}

async function saveHere(name, cat) {
  ui.saveOk = false;
  ui.saveMsg = 'Getting your location…'; render();
  try {
    const c = await getPos();
    state.stores.push({ id: Date.now().toString(36), name: clean(name, 60), cat, lat: +c.latitude.toFixed(4), lon: +c.longitude.toFixed(4) }); persist();
    ui.saveOk = true; ui.saveMsg = `✓ Saved. Next time here, tap "Use my location".`;
  } catch (e) { ui.saveMsg = `Couldn't get your location (${e.message || 'permission denied'}). Allow location for this site and try again.`; }
  render();
}


function meters(a, b) {
  const R = 6371000, r = x => x * Math.PI / 180;
  const dLat = r(b.lat - a.lat), dLon = r(b.lon - a.lon);
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

async function nearMe() {
  if (!state.stores.length) { ui.nearMsg = 'No saved stores yet. Save one under "Saved stores" while you\'re there.'; return render(); }
  ui.nearMsg = 'Checking location…'; render();
  try {
    const c = await getPos();
    const here = { lat: c.latitude, lon: c.longitude };
    const near = state.stores.map(s => ({ s, d: meters(here, s) })).sort((a, b) => a.d - b.d);
    if (near[0].d <= 250) { ui.nearMsg = ''; pickStore(near[0].s); return; }
    ui.nearMsg = `No saved store within 250 m. Closest: ${near[0].s.name} (${(near[0].d / 1609).toFixed(1)} mi).`;
  } catch (e) { ui.nearMsg = `Couldn't get location: ${e.message || 'permission denied'}`; }
  render();
}


// ---------- Perks ----------
function annivMonth(cardId) { const m = Number(S.anniversary?.[cardId]); return m >= 1 && m <= 12 ? m : null; }

function period(perk, cardId, now = new Date()) {
  const y = now.getFullYear(), mo = now.getMonth();
  switch (perk.period) {
    case 'month': return { key: `${y}-${mo + 1}`, resets: new Date(y, mo + 1, 1) };
    case 'quarter': { const q = Math.floor(mo / 3); return { key: `${y}Q${q}`, resets: new Date(y, q * 3 + 3, 1) }; }
    case 'semiannual': { const hf = mo < 6 ? 0 : 1; return { key: `${y}H${hf}`, resets: new Date(y, hf ? 12 : 6, 1) }; }
    case 'anniversary': {
      const am = annivMonth(cardId);
      if (!am) return { key: `${y}`, resets: new Date(y + 1, 0, 1), guess: true };
      const startYear = mo + 1 >= am ? y : y - 1;
      return { key: `${startYear}`, resets: new Date(startYear + 1, am - 1, 1) };
    }
    case '4years': return { key: 'last', resets: null };
    default: return { key: `${y}`, resets: new Date(y + 1, 0, 1) };
  }
}



const fmtDate = d => d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

function nextAnniv(cardId, now) {
  const am = annivMonth(cardId); const y = now.getFullYear();
  const d = new Date(y, am - 1, 1); return d > now ? d : new Date(y + 1, am - 1, 1);
}

function viewPerk(card, p, now) {
  const per = period(p, card.id, now);
  const rec = state.perks[p.id] || {};
  let used, status;
  if (p.period === '4years') {
    const last = rec.date ? new Date(rec.date) : null;
    const next = last ? new Date(last.getFullYear() + 4, last.getMonth(), last.getDate()) : null;
    used = !!(next && next > now);
    status = last ? `Used ${fmtDate(last)} · eligible again ${fmtDate(next)}` : 'Not used yet';
  } else {
    used = rec.key === per.key;
    status = `${used ? 'Used' : 'Available'} · resets ${fmtDate(per.resets)}${per.guess ? ' (approx.)' : ''}`;
  }
  const toggle = h('input', { type: 'checkbox', checked: used, 'aria-label': `Used ${p.name}`, onchange: e => {
    if (p.period === '4years') state.perks[p.id] = e.target.checked ? { date: new Date().toISOString().slice(0, 10) } : {};
    else state.perks[p.id] = e.target.checked ? { key: per.key } : {};
    persist(); render();
  } });
  const amount = p.unit ? `${Number(p.value).toLocaleString()} ${p.unit}` : money(p.value);
  return h('li', { class: used ? 'used' : '' },
    h('label', {}, toggle, h('span', {}, h('b', {}, amount), ` ${p.name}`)),
    h('div', { class: 'muted small' }, status),
    p.note ? h('div', { class: 'muted small' }, p.note) : null);
}


// ---------- My cards ----------
function bestFor(card) {
  return card.rules.filter(r => !r.choice && !r.rotating && r.rate > card.base && !/_travel$/.test(r.cat)).sort((a, b) => b.rate - a.rate).slice(0, 3)
    .map(r => `${rateTxt(card, r.rate)} ${r.merchants ? r.merchants[0] : catLabel(r.cat)}`);
}

function viewCards() {
  if (ui.sub === 'whatif') return h('section', {}, h('button', { class: 'link', onclick: () => { ui.sub = null; render(); toTop(); } }, '← My cards'), viewWhatIf());
  const open = myCards(S).find(c => c.id === ui.cardOpen);
  if (open) return h('section', {}, h('button', { class: 'link', onclick: () => { ui.cardOpen = null; render(); toTop(); } }, '← All my cards'), viewMyCard(open));
  const mine = myCards(S);
  const usedCurrencies = new Set(mine.filter(c => !c.custom).map(c => c.currency));
  const perkCards = mine.filter(c => (c.perks || []).length);
  const now = new Date();
  return h('section', {},
    h('h2', {}, `My cards (${mine.length})`),
    mine.length ? h('div', { class: 'cardlist' }, mine.map(c => h('button', { class: 'cardrow', onclick: () => { ui.cardOpen = c.id; render(); toTop(); } },
      h('span', {}, h('b', {}, c.name), h('span', { class: 'muted small' }, ` · ${c.annualFee ? money(c.annualFee) + '/yr' : 'no fee'}${c.foreignFee ? '' : ' · no foreign fee'}`),
        h('div', { class: 'small' }, (bestFor(c).length ? 'Best for ' + bestFor(c).join(', ') + ' · ' : '') + `${rateTxt(c, c.base)} everything else`)),
      h('span', { class: 'chev', 'aria-hidden': 'true' }, '›'))))
      : h('p', { class: 'muted' }, 'No cards yet.'),
    h('div', { class: 'row' }, h('button', { class: 'btn primary', onclick: () => { ui.setup = true; render(); toTop(); } }, mine.length ? '✏️ Add or remove cards' : '🔒 Set up your cards')),
    perkCards.length ? [h('h2', {}, 'Perks and credits'),
      h('p', { class: 'muted small' }, 'Tick a perk once you\'ve used it. It unticks itself when it resets.'),
      perkCards.map(card => h('div', { class: 'card' }, h('h3', {}, card.name),
        card.annualFee ? h('p', { class: 'small' }, `Annual fee ${money(card.annualFee)} · `,
          annivMonth(card.id) ? `due ${fmtDate(nextAnniv(card.id, now))}` : h('button', { class: 'link', onclick: () => { ui.cardOpen = card.id; render(); } }, 'set the month it\'s due')) : null,
        h('ul', { class: 'perks' }, card.perks.map(p => viewPerk(card, p, now)))))] : null,
    h('h2', {}, 'More'),
    h('div', { class: 'card menu' },
      h('button', { class: 'cardrow', onclick: () => { ui.sub = 'whatif'; render(); toTop(); } }, h('span', {}, '➕ Thinking about a new card? Compare it'), h('span', { class: 'chev' }, '›')),
      h('a', { class: 'cardrow', href: 'sync.html' }, h('span', {}, '☁️ Sync with Google Sheet'), h('span', { class: 'chev' }, '›')),
      h('button', { class: 'cardrow', onclick: () => { ui.tour = 1; render(); } }, h('span', {}, '❓ Show the quick tour'), h('span', { class: 'chev' }, '›'))),
    h('details', { class: 'card' }, h('summary', {}, 'Settings'),
      [...usedCurrencies].some(id => !CURRENCIES[id]?.fixed) ? [h('h3', {}, 'Point values (¢ per point or mile)'),
        h('p', { class: 'muted small' }, 'What a point is worth to you. 1¢ = cashing out.'),
        Object.entries(CURRENCIES).filter(([id, c]) => !c.fixed && usedCurrencies.has(id)).map(([id, c]) =>
          h('label', { class: 'field' }, h('span', {}, c.label),
            h('input', { type: 'number', step: '0.1', min: '0.1', max: '5', inputmode: 'decimal', value: S.cpp[id] ?? c.cpp,
              onchange: e => { const v = num(e.target.value, 0.1, 5); if (v) S.cpp[id] = v; else delete S.cpp[id]; persist(); render(); } })))] : null,
      h('h3', {}, `Saved store locations (${state.stores.length})`), viewSavedStores(),
      h('h3', {}, 'Data on this phone'),
      h('p', { class: 'small muted' }, 'Your cards, perks and deals are stored only in this browser, plus your Google Sheet if you sync.'),
      h('button', { class: 'btn danger', onclick: () => { if (confirmReset()) { store.reset(); location.reload(); } } }, 'Erase my data on this phone')));
}


// ---------- Wallet ----------
const MONTHS = ['—', 'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function removeCard(card) {
  if (card.custom) S.custom = S.custom.filter(c => c.id !== card.id);
  else S.mine = S.mine.filter(id => id !== card.id);
  for (const k of ['rates', 'anniversary', 'choice', 'rotating']) delete S[k][card.id];
  persist(); render();
}


function viewMyCard(card) {
  const q = quarterKey();
  const choiceRules = card.rules.filter(r => r.choice);
  const rotating = card.rules.find(r => r.rotating);
  const rot = S.rotating[card.id]?.q === q ? S.rotating[card.id].cats : [];
  return h('div', { class: 'card' },
    h('div', { class: 'cardhead' }, h('h3', {}, card.name),
      h('button', { class: 'x', 'aria-label': `Remove ${card.name}`, onclick: () => removeCard(card) }, '✕')),
    h('p', { class: 'small muted' }, `${card.annualFee ? money(card.annualFee) + '/yr' : 'No annual fee'} · ${card.foreignFee ? 'foreign fee' : 'no foreign fee'} · ${currencyLabel(card)}${card.custom ? ' · custom' : ''}`),
    choiceRules.length ? h('label', { class: 'field' }, h('span', {}, 'Bonus category'),
      h('select', { onchange: e => { if (e.target.value) S.choice[card.id] = e.target.value; else delete S.choice[card.id]; persist(); render(); } },
        h('option', { value: '' }, 'Choose…'), choiceRules.map(r => h('option', { value: r.cat, selected: S.choice[card.id] === r.cat }, catLabel(r.cat))))) : null,
    rotating ? h('div', {}, h('p', { class: 'small' }, h('b', {}, `5% this quarter (${q}): `), 'tick the categories you activated'),
      h('div', { class: 'chips' }, ROTATING_CATS.map(c => h('label', { class: 'chip' },
        h('input', { type: 'checkbox', checked: rot.includes(c), onchange: e => {
          const set = new Set(rot); e.target.checked ? set.add(c) : set.delete(c);
          S.rotating[card.id] = { q, cats: [...set] }; persist(); render(); } }), catLabel(c))))) : null,
    h('ul', {}, card.rules.filter(r => !r.choice && !r.rotating).map((r, _, __, i = card.rules.indexOf(r)) =>
      h('li', {}, h('b', {}, rateTxt(card, S.rates[card.id]?.[i] ?? r.rate)), ` ${r.merchants ? r.merchants.slice(0, 3).join(', ') + (r.merchants.length > 3 ? '…' : '') : catLabel(r.cat)}`)),
      h('li', {}, h('b', {}, rateTxt(card, card.base)), ' everything else')),
    h('details', { class: 'small' }, h('summary', {}, 'Change rates (if your bank changed them)'),
    h('ul', { class: 'small' }, card.rules.filter(r => !r.choice && !r.rotating).map(r => {
      const i = card.rules.indexOf(r);
      const o = S.rates[card.id]?.[i];
      return h('li', {}, `${r.merchants ? r.merchants.slice(0, 3).join(', ') + (r.merchants.length > 3 ? '…' : '') : catLabel(r.cat)}: `,
        h('input', { class: 'rate', type: 'number', step: '0.5', min: '0', max: '20', inputmode: 'decimal', value: o ?? r.rate, 'aria-label': `${card.name} ${catLabel(r.cat)} ${i} rate`,
          onchange: e => { const v = num(e.target.value, 0, 20); S.rates[card.id] ??= {};
            if (v != null && v !== r.rate) S.rates[card.id][i] = v; else delete S.rates[card.id][i]; persist(); render(); } }),
        r.note ? ` · ${r.note}` : '');
    }))),
    (card.notes || []).length ? h('ul', { class: 'small muted' }, card.notes.map(n => h('li', {}, n))) : null,
    (card.verify || []).length ? h('p', { class: 'small warn' }, `⚠ Not confirmed on issuer site: ${card.verify.join('; ')}`) : null,
    card.annualFee || (card.perks || []).some(p => p.period === 'anniversary') ? h('label', { class: 'field' }, h('span', {}, 'Anniversary month'),
      h('select', { onchange: e => { const v = Number(e.target.value); if (v) S.anniversary[card.id] = v; else delete S.anniversary[card.id]; persist(); render(); } },
        MONTHS.map((m, i) => h('option', { value: i, selected: (annivMonth(card.id) || 0) === i }, m)))) : null,
    card.src && !card.custom ? h('p', { class: 'small muted' }, `Terms checked ${'2026-12-07'} on ${new URL(card.src).hostname}`) : null);
}

function viewCustomForm() {
  const f = {
    name: h('input', { type: 'text', maxLength: 40, placeholder: 'e.g. Local credit union Visa', 'aria-label': 'Custom card name' }),
    network: h('select', { 'aria-label': 'Network' }, ['visa', 'mastercard', 'amex', 'discover'].map(n => h('option', { value: n }, n[0].toUpperCase() + n.slice(1)))),
    fee: h('input', { type: 'number', min: '0', max: '2000', step: '1', value: 0, inputmode: 'decimal', 'aria-label': 'Annual fee' }),
    ffee: h('input', { type: 'checkbox', 'aria-label': 'Has foreign transaction fee' }),
    type: h('select', { 'aria-label': 'Rewards type' }, h('option', { value: 'cash' }, 'Cash back %'), h('option', { value: 'points' }, 'Points / miles')),
    cpp: h('input', { type: 'number', min: '0.1', max: '5', step: '0.1', value: 1, inputmode: 'decimal', 'aria-label': 'Cents per point' }),
    base: h('input', { type: 'number', min: '0', max: '10', step: '0.25', value: 1, inputmode: 'decimal', 'aria-label': 'Base rate' }),
  };
  const bonusRows = [0, 1, 2, 3].map(i => ({
    cat: h('select', { 'aria-label': `Bonus category ${i + 1}` }, h('option', { value: '' }, '—'), CATEGORIES.filter(c => c.id !== 'other').map(c => h('option', { value: c.id }, c.label))),
    rate: h('input', { type: 'number', min: '0', max: '20', step: '0.5', inputmode: 'decimal', placeholder: 'rate', class: 'rate', 'aria-label': `Bonus rate ${i + 1}` }),
  }));
  const err = h('p', { class: 'warn small' });
  const add = () => {
    const name = clean(f.name.value, 40);
    const base = num(f.base.value, 0, 10);
    if (!name || base == null) { err.textContent = 'Name and a base rate are required.'; return; }
    const rules = bonusRows.map(r => ({ cat: r.cat.value, rate: num(r.rate.value, 0, 20) }))
      .filter(r => r.cat && r.rate != null).map(r => ({ cat: r.cat, rate: r.rate, note: `${trim(r.rate)}${f.type.value === 'cash' ? '%' : 'X'} ${catLabel(r.cat).toLowerCase()}` }));
    S.custom.push({ id: `custom_${Date.now().toString(36)}`, custom: true, name, issuer: 'Custom', network: f.network.value,
      currency: f.type.value === 'cash' ? 'cash' : 'points', cpp: f.type.value === 'cash' ? 1 : (num(f.cpp.value, 0.1, 5) || 1),
      annualFee: num(f.fee.value, 0, 2000) || 0, foreignFee: f.ffee.checked, base, rules, notes: [], perks: [] });
    ui.custom = false; persist(); render();
  };
  return h('div', { class: 'customform' },
    h('label', { class: 'field' }, h('span', {}, 'Name'), f.name),
    h('label', { class: 'field' }, h('span', {}, 'Network'), f.network),
    h('label', { class: 'field' }, h('span', {}, 'Annual fee $'), f.fee),
    h('label', { class: 'field' }, h('span', {}, 'Foreign transaction fee'), f.ffee),
    h('label', { class: 'field' }, h('span', {}, 'Rewards type'), f.type),
    h('label', { class: 'field' }, h('span', {}, 'Point value (¢, points only)'), f.cpp),
    h('label', { class: 'field' }, h('span', {}, 'Rate on everything'), f.base),
    h('p', { class: 'small' }, h('b', {}, 'Bonus categories (optional)')),
    bonusRows.map(r => h('div', { class: 'row' }, r.cat, r.rate)),
    err,
    h('div', { class: 'row' }, h('button', { class: 'btn', onclick: add }, 'Add card'), h('button', { class: 'btn', onclick: () => { ui.custom = false; render(); } }, 'Cancel')));
}

let resetArmed = 0;
function confirmReset() {
  const now = Date.now();
  if (now - resetArmed < 4000) return true;
  resetArmed = now; toast('Tap again to confirm.'); return false;
}

function toast(msg) {
  const t = h('div', { class: 'toast', role: 'status' }, msg);
  document.body.append(t); setTimeout(() => t.remove(), 3000);
}

// ---------- What-if ----------
function viewWhatIf() {
  const w = state.whatif;
  const have = new Set(S.mine);
  const upd = (k, v) => { w[k] = v; persist(); render(); };
  const card = w.pick === 'flat' || !CARDS.some(c => c.id === w.pick)
    ? { id: 'whatif_flat', name: `Flat ${trim(Number(w.rate) || 0)}% card`, currency: 'cash', base: Number(w.rate) || 0, annualFee: Number(w.fee) || 0, foreignFee: false, rules: [] }
    : CARDS.find(c => c.id === w.pick);
  const res = whatIf(card, w.spend, S);
  const sel = h('select', { 'aria-label': 'Card to test', onchange: e => upd('pick', e.target.value) },
    h('option', { value: 'flat', selected: w.pick === 'flat' }, 'A flat cash-back card…'),
    CARDS.filter(c => !have.has(c.id)).map(c => h('option', { value: c.id, selected: w.pick === c.id }, c.name)));
  return h('section', {},
    h('h2', {}, 'What if I add a card?'),
    h('div', { class: 'card' }, sel,
      w.pick === 'flat' ? [
        h('label', { class: 'field' }, h('span', {}, 'Flat cash back %'), h('input', { type: 'number', step: '0.25', min: '0', max: '10', inputmode: 'decimal', value: w.rate, onchange: e => upd('rate', num(e.target.value, 0, 10) || 0) })),
        h('label', { class: 'field' }, h('span', {}, 'Yearly cost (fee or membership)'), h('input', { type: 'number', step: '1', min: '0', inputmode: 'decimal', value: w.fee, onchange: e => upd('fee', num(e.target.value, 0, 5000) || 0) }))]
        : h('p', { class: 'small muted' }, `${card.annualFee ? money(card.annualFee) + '/yr fee' : 'No annual fee'}. ${(card.notes || []).slice(0, 2).join('. ')}`)),
    h('div', { class: 'card' },
      h('h3', {}, 'Rough monthly spend'),
      h('p', { class: 'small muted' }, 'Ballpark is fine. Stays on this phone.'),
      CATEGORIES.filter(c => !['inflight', 'united'].includes(c.id) && !c.id.endsWith('_travel')).map(c =>
        h('label', { class: 'field' }, h('span', {}, `${c.icon} ${c.label}`),
          h('input', { type: 'number', step: '10', min: '0', inputmode: 'decimal', placeholder: '0', value: w.spend[c.id] || '', 'aria-label': `Monthly ${c.label}`,
            onchange: e => { const v = num(e.target.value, 0, 1e6); if (v) w.spend[c.id] = v; else delete w.spend[c.id]; persist(); render(); } })))),
    h('div', { class: 'best' },
      h('div', { class: 'label' }, `${card.name} would add`),
      h('div', { class: 'name' }, `${res.net < 0 ? '−' : ''}${money(Math.abs(Math.round(res.net)))}/yr`),
      h('div', { class: 'why' }, `${money(Math.round(res.gain))} extra rewards − ${money(card.annualFee || 0)} yearly cost`)),
    res.rows.length ? h('ul', { class: 'small' }, res.rows.map(r =>
      h('li', {}, `${catLabel(r.cat)}: ${r.wins ? `${trim(r.newC)}¢ beats ${r.cur ? r.cur.card.name : 'nothing'} (${trim(r.curC)}¢), +${money(Math.round(r.yearly))}/yr` : `${r.cur ? r.cur.card.name : 'your cards'} still wins (${trim(r.curC)}¢)`}`))) : null,
    h('p', { class: 'muted small' }, 'Estimate ignores spending caps, credits and travel protections. Check the card\'s terms and any membership it requires.'));
}


// ---------- Shell ----------
// Home-screen app on iPhone: CSS viewport units can come up short by the status bar, leaving the tab bar
// floating. Size the app to the real screen and scroll inside <main> so the tab bar sits at the bottom edge.
const STANDALONE = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
function fitScreen() {
  if (!STANDALONE) return;
  const portrait = innerHeight >= innerWidth;
  const full = Math.max(innerHeight, portrait ? Math.max(screen.height, screen.width) : Math.min(screen.height, screen.width));
  document.documentElement.classList.add('standalone');
  document.documentElement.style.setProperty('--app-h', `${full}px`);
}
fitScreen();
addEventListener('resize', fitScreen);
addEventListener('orientationchange', () => setTimeout(fitScreen, 300));
function toTop() { window.scrollTo(0, 0); const m = document.getElementById('main'); if (m) m.scrollTop = 0; }

const TABS = [['shop', '🛒', 'Shop'], ['deals', '🏷️', 'Deals'], ['cards', '💳', 'My cards']];

function render() {
  const main = document.getElementById('main');
  const views = { shop: viewShop, deals: viewOffers, cards: viewCards };
  const focusedId = document.activeElement?.getAttribute('aria-label');
  main.replaceChildren(ui.setup ? viewSetup() : views[ui.tab](), ui.tour ? viewTour() : '');
  if (focusedId) main.querySelector(`[aria-label="${CSS.escape(focusedId)}"]`)?.focus();
  document.querySelector('header').replaceChildren(
    h('button', { class: 'hdr-title', onclick: () => { ui.setup = false; ui.tab = 'shop'; clearPick(); } }, '💳 Card Rewards'),
    h('span', { class: 'hdr-btns' },
      h('a', { class: 'hdr-btn', href: 'sync.html', 'aria-label': 'Sync with Google Sheet' }, '☁️'),
      h('button', { class: 'hdr-btn', 'aria-label': 'Quick tour', onclick: () => { ui.tour = 1; render(); } }, '?')));
  document.getElementById('nav').replaceChildren(...TABS.map(([id, ico, label]) =>
    h('button', { class: ui.tab === id && !ui.setup ? 'on' : '', 'aria-current': ui.tab === id && !ui.setup ? 'page' : null,
      onclick: () => { if (id === 'shop' && ui.tab === 'shop') { ui.cat = null; ui.merchant = null; } ui.setup = false; ui.cardOpen = null; ui.sub = null; ui.tab = id; render(); toTop(); } },
      h('span', { class: 'ico' }, ico), h('span', {}, label))));
}

try {
  render();
} catch (e) {
  // Never leave the user stuck: offer a reset if saved data breaks the app.
  document.getElementById('main').replaceChildren(h('div', { class: 'card' },
    h('h2', {}, 'Something went wrong'), h('p', {}, 'Your saved data on this phone could not be read.'),
    h('button', { class: 'btn danger', onclick: () => { store.reset(); location.reload(); } }, 'Reset app data')));
}

// If sync (or another tab) changed the saved data, reload it so this page never writes back an old copy.
window.addEventListener('storage', e => { if (e.key === 'card-rewards.v1') location.reload(); });
window.addEventListener('pageshow', e => { if (e.persisted) location.reload(); });

if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});
