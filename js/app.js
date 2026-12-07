import { CARDS, CATEGORIES, CURRENCIES, MERCHANTS, ROTATING_CATS } from './data.js';
import { rank, catLabel, trim, whatIf, myCards, quarterKey, currencyLabel } from './engine.js';
import * as store from './store.js';
import { BANKS, parseOffers, mergeOffers, offersFor, expiringSoon, daysLeft, todayStr, isLive, norm } from './offers.js';

// Refuse to run inside a frame (clickjacking guard; meta CSP can't set frame-ancestors).
if (window.top !== window.self) { document.documentElement.replaceChildren(); throw new Error('framed'); }

const state = store.load();
const ui = { tab: state.settings.mine.length || state.settings.custom.length ? 'find' : 'wallet', cat: null, merchant: null, abroad: false, query: '', nearMsg: '', addOpen: false };
const persist = () => store.save(state);
const S = state.settings;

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
  for (const kid of kids.flat()) {
    if (kid == null || kid === false) continue;
    el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return el;
}

const money = n => `$${Number(n).toLocaleString(undefined, { maximumFractionDigits: n % 1 ? 2 : 0 })}`;
const num = (v, lo, hi) => { const x = parseFloat(v); return Number.isFinite(x) && x >= lo && x <= hi ? x : null; };
const clean = (s, max) => String(s || '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, max);

// ---------- Find ----------
function findMerchant(q) {
  const s = q.trim().toLowerCase();
  if (!s) return null;
  return MERCHANTS.find(m => m.name.toLowerCase() === s) || MERCHANTS.find(m => m.name.toLowerCase().startsWith(s)) || null;
}

function viewFind() {
  if (!myCards(S).length) {
    return h('section', {}, h('div', { class: 'card' }, h('h2', {}, 'Pick your cards first'),
      h('p', {}, 'Go to Wallet and add the cards you carry. They\'re saved only on this phone.'),
      h('button', { class: 'btn', onclick: () => { ui.tab = 'wallet'; ui.addOpen = true; render(); } }, 'Open Wallet')));
  }
  // Selected store/category banner: always shows what the app is answering for.
  const selected = ui.cat ? h('div', { class: 'selected' },
    h('div', {}, h('div', { class: 'label' }, ui.merchant ? 'Shopping at' : 'Category'),
      h('div', { class: 'sel-name' }, ui.merchant ? `📍 ${ui.merchant.name}` : catLabel(ui.cat)),
      ui.merchant ? h('div', { class: 'small muted' }, `Counts as: ${catLabel(ui.cat)}`) : null),
    h('button', { class: 'btn', onclick: clearPick }, 'Change')) : null;

  const sugg = h('div', { class: 'sugg', role: 'listbox' });
  const input = h('input', {
    type: 'search', placeholder: 'Type the store you\'re at, e.g. Shell', value: ui.query, autocomplete: 'off', 'aria-label': 'Store name',
    oninput: e => { ui.query = e.target.value; ui.unknown = false; fillSuggestions(sugg, ui.query); },
    onkeydown: e => { if (e.key === 'Enter') { e.preventDefault(); const list = matches(ui.query); if (list.length) pickMatch(list[0]); else if (ui.query.trim()) { ui.unknown = true; render(); } } },
  });
  fillSuggestions(sugg, ui.cat ? '' : ui.query);

  const tiles = h('div', { class: 'tiles' }, CATEGORIES.map(c =>
    h('button', { class: 'tile' + (ui.cat === c.id ? ' on' : ''), onclick: () => {
      if (ui.unknown && ui.query.trim()) { ui.merchant = { name: clean(ui.query, 60), cat: c.id, networks: null, note: '' }; ui.unknown = false; }
      else { ui.merchant = null; ui.query = ''; }
      ui.cat = c.id; render(); window.scrollTo(0, 0); } },
      h('span', { class: 'ico' }, c.icon), h('span', {}, c.label))));
  const abroad = h('label', { class: 'switch' },
    h('input', { type: 'checkbox', checked: ui.abroad, onchange: e => { ui.abroad = e.target.checked; render(); } }),
    h('span', {}, 'I\'m abroad (hide cards with foreign fees)'));
  return h('section', {},
    selected ? [selected, viewResult()] : [
      h('div', { class: 'searchrow' }, input, sugg),
      ui.unknown ? h('p', { class: 'warn small' }, `"${clean(ui.query, 60)}" isn't in the list. Tap the category it belongs to below.`) : null,
      h('div', { class: 'row' }, h('button', { class: 'btn', onclick: nearMe }, '📍 Am I at a saved store?')),
      ui.nearMsg ? h('p', { class: 'hint' }, ui.nearMsg) : null],
    h('div', { class: 'row' }, abroad),
    rotatingReminder(),
    h('h2', {}, ui.unknown ? 'Which category is it?' : 'Or pick a category'), tiles,
    viewSavedStores());
}

function clearPick() { ui.cat = null; ui.merchant = null; ui.query = ''; ui.unknown = false; ui.nearMsg = ''; render(); setTimeout(() => document.querySelector('[aria-label="Store name"]')?.focus(), 0); }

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
  return h('p', { class: 'warn small' }, `Set this quarter's 5% categories in Wallet: ${due.map(c => c.name).join(', ')}`);
}

function pickMerchant(m) { ui.merchant = m; ui.cat = m.cat; ui.query = m.name; ui.nearMsg = ''; ui.unknown = false; render(); window.scrollTo(0, 0); }

function viewResult() {
  const { ranked, excluded } = rank(ui.cat, { abroad: ui.abroad, merchant: ui.merchant }, S);
  const [best, ...rest] = ranked;
  return h('div', { class: 'result' },
    ui.merchant?.note ? h('p', { class: 'warn' }, ui.merchant.note) : null,
    best ? h('div', { class: 'best' },
      h('div', { class: 'label' }, 'Pay with'),
      h('div', { class: 'name' }, best.card.name),
      h('div', { class: 'earn' }, `${best.earn} ≈ ${trim(best.cents)}¢ per $1`),
      h('div', { class: 'why' }, best.why)) : h('p', { class: 'warn' }, 'None of your cards fit.'),
    rest.length ? h('ol', { class: 'rest', start: 2 }, rest.map(r =>
      h('li', {}, h('b', {}, r.card.name), ` · ${trim(r.cents)}¢ · `, h('span', { class: 'muted' }, r.why)))) : null,
    excluded.length ? h('p', { class: 'muted small' }, 'Skipped: ', excluded.map(x => `${x.card.name} (${x.why})`).join('; ')) : null,
    best?.capped ? h('p', { class: 'muted small' }, 'This bonus has a spending cap. Once you hit it, the next card down wins.') : null,
    ui.merchant ? viewStoreOffers(ui.merchant.name) : null);
}

function viewStoreOffers(name) {
  const list = offersFor(name, state.offers);
  if (!list.length) return state.offers.length ? h('p', { class: 'muted small' }, `No saved card offers for ${name}.`) : null;
  return h('div', { class: 'card offers' },
    h('h3', {}, `🏷️ Card offers at ${name}`),
    h('ul', { class: 'list' }, list.map(viewOfferItem)),
    h('p', { class: 'muted small' }, 'An offer only pays on the card it belongs to, and only once added. This can beat the card above.'));
}

function viewOfferItem(o) {
  const d = daysLeft(o, todayStr());
  return h('li', {},
    h('b', {}, o.value || 'Offer'), ` · ${o.merchant} · ${BANKS[o.bank]} card`,
    h('div', { class: 'small ' + (o.added ? 'ok' : 'warn') }, o.added ? '✓ Added' : 'Not added yet: add it on the bank site first'),
    h('div', { class: 'muted small' }, d == null ? 'No end date shown' : d === 0 ? 'Ends today' : `Ends ${o.expires} (${d} day${d === 1 ? '' : 's'})`));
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
    h('h2', {}, 'Card offers'),
    live.length ? h('p', { class: 'small' }, `${live.length} offers saved`, byBank.length ? ` (${byBank.map(([b, n]) => `${BANKS[b]} ${n}`).join(', ')})` : '',
      state.offersAt ? ` · updated ${state.offersAt}` : '') : h('p', { class: 'muted small' }, 'No offers yet. On your computer: open the bank\'s offers page, click the extension, Scan, then "Copy offers". Paste it below.'),
    live.length ? [search, resultsBox] : null,
    soon.length ? h('div', { class: 'card' }, h('h3', {}, `⏳ Ending in the next 2 weeks (${soon.length})`), h('ul', { class: 'list' }, soon.slice(0, 40).map(viewOfferItem))) : null,
    h('details', { class: 'card', open: !live.length || null },
      h('summary', {}, 'Paste offers from the extension'),
      h('p', { class: 'muted small' }, 'A new paste replaces that bank\'s saved offers. Kept on this device only.'),
      box, h('div', { class: 'row' }, h('button', { class: 'btn', onclick: doImport }, 'Save offers')),
      ui.offerMsg ? h('p', { class: ui.offerOk ? 'ok small' : 'warn small', role: 'status' }, ui.offerMsg) : null),
    state.offers.length ? h('button', { class: 'btn danger', onclick: () => { if (confirmReset()) { state.offers = []; state.offersAt = null; ui.offerMsg = ''; persist(); render(); } } }, 'Clear saved offers') : null);
}

// Saved stores: coordinates stay on this phone only.
function viewSavedStores() {
  const nameIn = h('input', { type: 'text', placeholder: 'Store name', list: 'merchants', maxLength: 60, 'aria-label': 'Store to save', value: ui.merchant?.name || '' });
  const datalist = h('datalist', { id: 'merchants' }, MERCHANTS.map(m => h('option', { value: m.name })));
  const catSel = h('select', { 'aria-label': 'Category' }, CATEGORIES.map(c => h('option', { value: c.id }, c.label)));
  nameIn.addEventListener('change', () => { const m = findMerchant(nameIn.value); if (m) catSel.value = m.cat; });
  if (ui.merchant) catSel.value = ui.cat;
  return h('details', { class: 'stores', open: ui.storesOpen || null, ontoggle: e => { ui.storesOpen = e.target.open; } },
    h('summary', {}, `Saved stores (${state.stores.length}) · kept on this phone only`),
    h('p', { class: 'muted small' }, 'Standing in a store you visit often? Save it here. Next time, "Am I at a saved store?" finds it. Your location is checked on this phone and never sent anywhere.'),
    h('div', { class: 'row' }, nameIn, datalist, catSel, h('button', { class: 'btn', onclick: () => saveHere(clean(nameIn.value, 60), catSel.value) }, 'Save this store')),
    ui.saveMsg ? h('p', { class: ui.saveOk ? 'ok small' : 'warn small', role: 'status' }, ui.saveMsg) : null,
    h('ul', { class: 'list' }, state.stores.map(s =>
      h('li', {}, h('button', { class: 'link', onclick: () => pickStore(s) }, s.name), ` · ${catLabel(s.cat)} `,
        h('button', { class: 'x', 'aria-label': `Delete ${s.name}`, onclick: () => { state.stores = state.stores.filter(x => x.id !== s.id); persist(); render(); } }, '✕')))));
}

function pickStore(s) {
  const m = findMerchant(s.name);
  ui.merchant = m && m.name.toLowerCase() === s.name.toLowerCase() ? m : { name: s.name, cat: s.cat, networks: null, note: '' };
  ui.cat = s.cat; ui.query = s.name; ui.unknown = false; render(); window.scrollTo(0, 0);
}

function getPos() {
  return new Promise((resolve, reject) => {
    if (!('geolocation' in navigator)) return reject(new Error('Location not available on this device.'));
    navigator.geolocation.getCurrentPosition(p => resolve(p.coords), reject, { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 });
  });
}

async function saveHere(name, cat) {
  ui.storesOpen = true; ui.saveOk = false;
  if (!name) { ui.saveMsg = 'Type the store name first.'; return render(); }
  ui.saveMsg = 'Getting your location…'; render();
  try {
    const c = await getPos();
    const store = { id: Date.now().toString(36), name, cat, lat: +c.latitude.toFixed(4), lon: +c.longitude.toFixed(4) };
    state.stores.push(store); persist();
    ui.saveOk = true; ui.saveMsg = `✓ Saved ${name}. Next time, tap "Am I at a saved store?" here.`;
    toast(`Saved ${name}`);
    pickStore(store); return;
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

function viewPerks() {
  const now = new Date();
  const cards = myCards(S).filter(c => (c.perks || []).length || c.annualFee);
  return h('section', {},
    h('h2', {}, 'Perks and credits'),
    cards.length ? h('p', { class: 'muted small' }, 'Tick a perk once you\'ve used it. It unticks itself when it resets. Set each card\'s anniversary month in Wallet for exact dates.')
      : h('p', { class: 'muted' }, 'None of your cards have credits to track.'),
    cards.map(card => h('div', { class: 'card' },
      h('h3', {}, card.name),
      card.annualFee ? h('p', { class: 'small' }, `Annual fee ${money(card.annualFee)} · `,
        annivMonth(card.id) ? `due ${fmtDate(nextAnniv(card.id, now))}` : h('span', { class: 'warn' }, 'set anniversary month in Wallet')) : null,
      h('ul', { class: 'perks' }, (card.perks || []).map(p => viewPerk(card, p, now))))));
}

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

// ---------- Wallet ----------
const MONTHS = ['—', 'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function removeCard(card) {
  if (card.custom) S.custom = S.custom.filter(c => c.id !== card.id);
  else S.mine = S.mine.filter(id => id !== card.id);
  for (const k of ['rates', 'anniversary', 'choice', 'rotating']) delete S[k][card.id];
  persist(); render();
}

function viewWallet() {
  const mine = myCards(S);
  const usedCurrencies = new Set(mine.filter(c => !c.custom).map(c => c.currency));
  return h('section', {},
    h('h2', {}, `My cards (${mine.length})`),
    h('p', { class: 'muted small' }, 'Your card list is saved only on this phone.'),
    mine.map(viewMyCard),
    viewAddCard(),
    [...usedCurrencies].some(id => !CURRENCIES[id]?.fixed) ? h('div', { class: 'card' },
      h('h3', {}, 'Point values (¢ per point/mile)'),
      h('p', { class: 'muted small' }, 'How much a point is worth to you. 1¢ = cashing out.'),
      Object.entries(CURRENCIES).filter(([id, c]) => !c.fixed && usedCurrencies.has(id)).map(([id, c]) =>
        h('label', { class: 'field' }, h('span', {}, c.label),
          h('input', { type: 'number', step: '0.1', min: '0.1', max: '5', inputmode: 'decimal', value: S.cpp[id] ?? c.cpp,
            onchange: e => { const v = num(e.target.value, 0.1, 5); if (v) S.cpp[id] = v; else delete S.cpp[id]; persist(); render(); } })))) : null,
    h('div', { class: 'card' },
      h('h3', {}, 'Data on this phone'),
      h('p', {}, h('a', { class: 'btn', href: 'sync.html' }, '☁️ Sync with Google Sheet')),
      h('p', { class: 'small muted' }, 'Everything you enter is stored only in this browser on this device.'),
      h('button', { class: 'btn danger', onclick: () => { if (confirmReset()) { store.reset(); location.reload(); } } }, 'Erase my data on this phone')));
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
    h('ul', { class: 'small' }, card.rules.filter(r => !r.choice && !r.rotating).map(r => {
      const i = card.rules.indexOf(r);
      const o = S.rates[card.id]?.[i];
      return h('li', {}, `${r.merchants ? r.merchants.slice(0, 3).join(', ') + (r.merchants.length > 3 ? '…' : '') : catLabel(r.cat)}: `,
        h('input', { class: 'rate', type: 'number', step: '0.5', min: '0', max: '20', inputmode: 'decimal', value: o ?? r.rate, 'aria-label': `${card.name} ${catLabel(r.cat)} ${i} rate`,
          onchange: e => { const v = num(e.target.value, 0, 20); S.rates[card.id] ??= {};
            if (v != null && v !== r.rate) S.rates[card.id][i] = v; else delete S.rates[card.id][i]; persist(); render(); } }),
        r.note ? ` · ${r.note}` : '');
    }), h('li', {}, `Everything else: ${trim(card.base)}${card.currency === 'cash' ? '%' : 'X'}`)),
    (card.notes || []).length ? h('ul', { class: 'small muted' }, card.notes.map(n => h('li', {}, n))) : null,
    (card.verify || []).length ? h('p', { class: 'small warn' }, `⚠ Not confirmed on issuer site: ${card.verify.join('; ')}`) : null,
    card.annualFee || (card.perks || []).some(p => p.period === 'anniversary') ? h('label', { class: 'field' }, h('span', {}, 'Anniversary month'),
      h('select', { onchange: e => { const v = Number(e.target.value); if (v) S.anniversary[card.id] = v; else delete S.anniversary[card.id]; persist(); render(); } },
        MONTHS.map((m, i) => h('option', { value: i, selected: (annivMonth(card.id) || 0) === i }, m)))) : null,
    card.src && !card.custom ? h('p', { class: 'small muted' }, `Terms checked ${'2026-12-07'} on ${new URL(card.src).hostname}`) : null);
}

function viewAddCard() {
  const have = new Set(S.mine);
  const issuers = [...new Set(CARDS.map(c => c.issuer))];
  const sel = h('select', { 'aria-label': 'Card to add' }, h('option', { value: '' }, 'Choose a card…'),
    issuers.map(iss => h('optgroup', { label: iss }, CARDS.filter(c => c.issuer === iss && !have.has(c.id)).map(c => h('option', { value: c.id }, c.name)))),
    h('option', { value: '__custom' }, 'My card isn\'t listed (custom)…'));
  sel.addEventListener('change', () => {
    if (sel.value === '__custom') { ui.custom = true; render(); return; }
    if (sel.value) { S.mine.push(sel.value); persist(); render(); }
  });
  return h('div', { class: 'card add' }, h('h3', {}, '➕ Add a card'), sel, ui.custom ? viewCustomForm() : null);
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
const TABS = [['find', '🔎', 'Find'], ['offers', '🏷️', 'Offers'], ['perks', '🎟️', 'Perks'], ['wallet', '💳', 'Wallet'], ['whatif', '➕', 'What-if']];

function render() {
  const main = document.getElementById('main');
  const views = { find: viewFind, offers: viewOffers, perks: viewPerks, wallet: viewWallet, whatif: viewWhatIf };
  const focusedId = document.activeElement?.getAttribute('aria-label');
  main.replaceChildren(views[ui.tab]());
  if (focusedId) main.querySelector(`[aria-label="${CSS.escape(focusedId)}"]`)?.focus();
  document.getElementById('nav').replaceChildren(...TABS.map(([id, ico, label]) =>
    h('button', { class: ui.tab === id ? 'on' : '', 'aria-current': ui.tab === id ? 'page' : null, onclick: () => { ui.tab = id; render(); window.scrollTo(0, 0); } },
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
