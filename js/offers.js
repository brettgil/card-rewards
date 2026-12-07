// Card offers pasted from the extension's "Copy offers" button.
// Parsed strictly: only whitelisted fields, length-limited, plain text. Stored on this device only.
export const BANKS = { chase: 'Chase', citi: 'Citi', capitalone: 'Capital One', pnc: 'PNC', amex: 'Amex', bofa: 'Bank of America', wellsfargo: 'Wells Fargo' };
const MAX_OFFERS = 2000;
const MAX_PASTE = 1_000_000;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const ctrl = s => s.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();

export function cleanOffer(o) {
  if (!o || typeof o !== 'object' || Array.isArray(o)) return null;
  if (typeof o.bank !== 'string' || !Object.hasOwn(BANKS, o.bank)) return null;
  if (typeof o.merchant !== 'string') return null;
  const merchant = ctrl(o.merchant).slice(0, 80);
  if (!merchant) return null;
  const value = typeof o.value === 'string' ? ctrl(o.value).slice(0, 60) : '';
  const expires = typeof o.expires === 'string' && DATE_RE.test(o.expires) && !Number.isNaN(Date.parse(o.expires)) ? o.expires : null;
  return { bank: o.bank, merchant, value, expires, added: o.added === true };
}

// Returns { offers, error }. Never throws.
export function parseOffers(text) {
  if (typeof text !== 'string' || !text.trim()) return { offers: [], error: 'Nothing pasted.' };
  if (text.length > MAX_PASTE) return { offers: [], error: 'That paste is too big.' };
  let data;
  try { data = JSON.parse(text); } catch { return { offers: [], error: 'That isn\'t the copied offers text. Use "Copy offers" in the extension, then paste here.' }; }
  if (!Array.isArray(data)) return { offers: [], error: 'That isn\'t the copied offers list.' };
  const seen = new Set();
  const offers = [];
  for (const raw of data.slice(0, MAX_OFFERS)) {
    const o = cleanOffer(raw);
    if (!o) continue;
    const k = offerKey(o);
    if (seen.has(k)) continue;
    seen.add(k); offers.push(o);
  }
  if (!offers.length) return { offers: [], error: 'No offers found in that paste.' };
  return { offers, error: null };
}

export const offerKey = o => `${o.bank}|${norm(o.merchant)}|${o.value.toLowerCase()}`;

// A new paste replaces the saved offers of each bank it contains; other banks are kept.
export function mergeOffers(saved, incoming) {
  const banks = new Set(incoming.map(o => o.bank));
  return [...saved.filter(o => !banks.has(o.bank)), ...incoming].slice(0, MAX_OFFERS);
}

export const norm = s => String(s).toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '');

export const isLive = (o, today) => !o.expires || o.expires >= today;
export const todayStr = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export function daysLeft(o, today) {
  if (!o.expires) return null;
  return Math.round((Date.parse(o.expires) - Date.parse(today)) / 86400000);
}

// Offers whose merchant matches a store name (either name contains the other, 3+ letters).
export function offersFor(name, offers, today = todayStr()) {
  const q = norm(name || '');
  if (q.length < 3) return [];
  return offers.filter(o => isLive(o, today)).filter(o => {
    const m = norm(o.merchant);
    return m.length >= 3 && (m.includes(q) || q.includes(m));
  });
}

export function expiringSoon(offers, days = 14, today = todayStr()) {
  return offers.filter(o => isLive(o, today) && o.expires && daysLeft(o, today) <= days)
    .sort((a, b) => a.expires.localeCompare(b.expires));
}
