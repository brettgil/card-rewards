// All personal data stays in this browser's localStorage on this device.
import { cleanOffer } from './offers.js';
import { CARDS, CATEGORIES } from './data.js';

const CARD_IDS = new Set(CARDS.map(c => c.id));
const CAT_IDS = new Set(CATEGORIES.map(c => c.id));
const CUSTOM_ID = /^custom_[a-z0-9]{1,20}$/;

const KEY = 'card-rewards.v1';

const obj = v => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
const arr = v => (Array.isArray(v) ? v : []);

const fin = v => typeof v === 'number' && Number.isFinite(v);
const str = (v, max) => typeof v === 'string' && v.length > 0 && v.length <= max;
const goodRule = r => r && str(r.cat, 40) && fin(r.rate) && r.rate >= 0 && r.rate <= 20;
const goodCustom = c => c && c.custom === true && typeof c.id === 'string' && CUSTOM_ID.test(c.id) && str(c.name, 40) && fin(c.base) && Array.isArray(c.rules) && c.rules.every(goodRule)
  && !('src' in c) && !('merchants' in c);
const goodStore = x => x && str(x.id, 40) && str(x.name, 60) && str(x.cat, 40) && fin(x.lat) && fin(x.lon);

// Copy only well-formed entries of a map (safe keys, validated values).
const mapOf = (o, valid, max = 200) => {
  const out = {};
  for (const [k, v] of Object.entries(obj(o)).slice(0, max)) {
    if (k.length > 60 || k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
    const c = valid(v);
    if (c !== undefined) out[k] = c;
  }
  return out;
};
const numIn = (lo, hi) => v => (fin(v) && v >= lo && v <= hi ? v : undefined);
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const perkRec = v => {
  v = obj(v);
  if (str(v.key, 20)) return { key: v.key };
  if (typeof v.date === 'string' && DAY_RE.test(v.date)) return { date: v.date };
  return {};
};

const DEFAULTS = () => ({
  settings: { mine: [], custom: [], cpp: {}, rates: {}, anniversary: {}, choice: {}, rotating: {} },
  perks: {},
  stores: [],
  offers: [],
  offersAt: null,
  whatif: { pick: 'flat', rate: 3, fee: 0, spend: {} },
  recent: [],
  tourSeen: false,
});

export function load() {
  try {
    return sanitize(JSON.parse(localStorage.getItem(KEY) || '{}'));
  } catch {
    return DEFAULTS();
  }
}

// Whitelist every field. Used for this device's saved data and for anything read back from the sync Sheet.
export function sanitize(data) {
  const d = DEFAULTS();
  try {
    data = obj(data);
    const s = obj(data.settings);
    return {
      settings: {
        mine: [...new Set(arr(s.mine).filter(x => typeof x === 'string' && CARD_IDS.has(x)))].slice(0, 60),
        custom: arr(s.custom).filter(goodCustom).slice(0, 40).map(c => ({ id: c.id, custom: true, name: c.name, issuer: 'Custom', base: c.base,
          network: ['visa', 'mastercard', 'amex', 'discover'].includes(c.network) ? c.network : 'visa',
          currency: c.currency === 'cash' ? 'cash' : 'points', cpp: fin(c.cpp) && c.cpp > 0 && c.cpp <= 5 ? c.cpp : 1,
          annualFee: fin(c.annualFee) && c.annualFee >= 0 ? c.annualFee : 0, foreignFee: c.foreignFee === true, rules: c.rules.map(r => ({ cat: r.cat, rate: r.rate, note: typeof r.note === 'string' ? r.note.slice(0, 80) : '' })), notes: [], perks: [] })),
        cpp: mapOf(s.cpp, numIn(0.1, 5)),
        rates: mapOf(s.rates, r => mapOf(r, numIn(0, 20), 40)),
        anniversary: mapOf(s.anniversary, v => (Number.isInteger(v) && v >= 1 && v <= 12 ? v : undefined)),
        choice: mapOf(s.choice, v => (str(v, 40) ? v : undefined)),
        rotating: mapOf(s.rotating, v => (v && str(v.q, 10) && Array.isArray(v.cats) ? { q: v.q, cats: v.cats.filter(c => str(c, 40)).slice(0, 12) } : undefined)),
      },
      perks: mapOf(data.perks, perkRec, 500),
      stores: arr(data.stores).filter(goodStore),
      offers: arr(data.offers).map(cleanOffer).filter(Boolean).slice(0, 2000),
      offersAt: typeof data.offersAt === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(data.offersAt) ? data.offersAt : null,
      recent: arr(data.recent).filter(r => r && str(r.name, 60) && CAT_IDS.has(r.cat)).slice(0, 8).map(r => ({ name: r.name.replace(/[\u0000-\u001f]/g, ''), cat: r.cat })),
      tourSeen: data.tourSeen === true,
      whatif: (w => ({ pick: str(w.pick, 40) ? w.pick : 'flat', rate: numIn(0, 10)(w.rate) ?? 3, fee: numIn(0, 5000)(w.fee) ?? 0, spend: mapOf(w.spend, numIn(0, 1e6), 40) }))(obj(data.whatif)),
    };
  } catch {
    return d;
  }
}

export function save(state) {
  localStorage.setItem(KEY, JSON.stringify(state));
}

export function reset() {
  localStorage.removeItem(KEY);
}
