// All personal data stays in this browser's localStorage on this device.
import { cleanOffer } from './offers.js';

const KEY = 'card-rewards.v1';

const obj = v => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
const arr = v => (Array.isArray(v) ? v : []);

const fin = v => typeof v === 'number' && Number.isFinite(v);
const str = (v, max) => typeof v === 'string' && v.length > 0 && v.length <= max;
const goodRule = r => r && str(r.cat, 40) && fin(r.rate) && r.rate >= 0 && r.rate <= 20;
const goodCustom = c => c && c.custom === true && str(c.id, 40) && str(c.name, 40) && fin(c.base) && Array.isArray(c.rules) && c.rules.every(goodRule)
  && !('src' in c) && !('merchants' in c);
const goodStore = x => x && str(x.id, 40) && str(x.name, 60) && str(x.cat, 40) && fin(x.lat) && fin(x.lon);

const DEFAULTS = () => ({
  settings: { mine: [], custom: [], cpp: {}, rates: {}, anniversary: {}, choice: {}, rotating: {} },
  perks: {},
  stores: [],
  offers: [],
  offersAt: null,
  whatif: { pick: 'flat', rate: 3, fee: 0, spend: {} },
});

export function load() {
  const d = DEFAULTS();
  try {
    const data = JSON.parse(localStorage.getItem(KEY) || '{}');
    const s = obj(data.settings);
    return {
      settings: {
        mine: arr(s.mine).filter(x => typeof x === 'string'),
        custom: arr(s.custom).filter(goodCustom).map(c => ({ id: c.id, custom: true, name: c.name, issuer: 'Custom', base: c.base,
          network: ['visa', 'mastercard', 'amex', 'discover'].includes(c.network) ? c.network : 'visa',
          currency: c.currency === 'cash' ? 'cash' : 'points', cpp: fin(c.cpp) && c.cpp > 0 && c.cpp <= 5 ? c.cpp : 1,
          annualFee: fin(c.annualFee) && c.annualFee >= 0 ? c.annualFee : 0, foreignFee: c.foreignFee === true, rules: c.rules.map(r => ({ cat: r.cat, rate: r.rate, note: typeof r.note === 'string' ? r.note.slice(0, 80) : '' })), notes: [], perks: [] })),
        cpp: obj(s.cpp), rates: obj(s.rates), anniversary: obj(s.anniversary), choice: obj(s.choice), rotating: obj(s.rotating),
      },
      perks: obj(data.perks),
      stores: arr(data.stores).filter(goodStore),
      offers: arr(data.offers).map(cleanOffer).filter(Boolean).slice(0, 2000),
      offersAt: typeof data.offersAt === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(data.offersAt) ? data.offersAt : null,
      whatif: { ...d.whatif, ...obj(data.whatif), spend: obj(obj(data.whatif).spend) },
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
