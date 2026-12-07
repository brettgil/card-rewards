import { CARDS, CURRENCIES, CATEGORIES, PARENT } from './data.js';

// settings: { mine: [ids], custom: [cards], cpp: {}, rates: {cardId: {ruleIndex: rate}}, choice: {cardId: cat}, rotating: {cardId: {q, cats}} }

export function myCards(settings = {}) {
  const mine = new Set(settings.mine || []);
  return [...CARDS.filter(c => mine.has(c.id)), ...(settings.custom || [])];
}

export function cppFor(card, settings = {}) {
  if (card.custom) return card.currency === 'cash' ? 1 : (Number(card.cpp) > 0 ? Number(card.cpp) : 1);
  const cur = CURRENCIES[card.currency];
  if (!cur || cur.fixed) return 1;
  const v = Number(settings.cpp?.[card.currency]);
  return Number.isFinite(v) && v > 0 ? v : cur.cpp;
}

export function currencyLabel(card) {
  if (card.custom) return card.currency === 'cash' ? 'cash back' : 'points';
  return CURRENCIES[card.currency]?.label || 'points';
}

export function quarterKey(d = new Date()) {
  return `${d.getFullYear()}Q${Math.floor(d.getMonth() / 3) + 1}`;
}

function lineage(cat) {
  const out = [cat];
  while (PARENT[out[out.length - 1]]) out.push(PARENT[out[out.length - 1]]);
  return out;
}

const sameName = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();

// The best rule of this card that applies to this purchase, or null.
export function bestRule(card, cat, merchant, settings = {}, now = new Date()) {
  const chain = lineage(cat);
  const rot = settings.rotating?.[card.id];
  const rotCats = rot && rot.q === quarterKey(now) ? rot.cats || [] : [];
  let best = null;
  card.rules.forEach((rule, i) => {
    let depth;
    if (rule.merchants) {
      if (!merchant || !rule.merchants.some(m => sameName(m, merchant.name))) return;
      depth = 0;
    } else if (rule.rotating) {
      depth = chain.findIndex(c => rotCats.includes(c));
      if (depth < 0) return;
    } else {
      depth = chain.indexOf(rule.cat);
      if (depth < 0) return;
      if (rule.choice && settings.choice?.[card.id] !== rule.cat) return;
    }
    const o = Number(settings.rates?.[card.id]?.[i]);
    const rate = Number.isFinite(o) ? o : rule.rate;
    if (!best || rate > best.rate || (rate === best.rate && depth < best.depth)) best = { rule, rate, depth, index: i };
  });
  return best;
}

// Rank the user's cards for a category. Returns { ranked, excluded }.
export function rank(cat, { abroad = false, merchant = null, cards = null } = {}, settings = {}) {
  const list = cards || myCards(settings);
  const ranked = [];
  const excluded = [];
  for (const card of list) {
    if (abroad && card.foreignFee) { excluded.push({ card, why: 'foreign fee' }); continue; }
    if (merchant?.networks && card.network && !merchant.networks.includes(card.network)) {
      excluded.push({ card, why: `${merchant.networks.join('/')} only` }); continue;
    }
    const hit = bestRule(card, cat, merchant, settings);
    const useRule = hit && (hit.rate > card.base || hit.rule.prefer);
    const rate = useRule ? hit.rate : card.base;
    const cents = rate * cppFor(card, settings);
    const earn = card.currency === 'cash' ? `${trim(rate)}%` : `${trim(rate)}X ${currencyLabel(card)}`;
    const why = useRule ? (hit.rule.note || earn) : `${earn} on everything`;
    ranked.push({ card, rate, cents, prefer: !!(useRule && hit.rule.prefer), capped: !!(useRule && hit.rule.cap), earn, why });
  }
  ranked.sort((a, b) =>
    (b.prefer - a.prefer) || (b.cents - a.cents) || (a.capped - b.capped) || ((a.card.annualFee || 0) - (b.card.annualFee || 0)));
  return { ranked, excluded };
}

export function catLabel(id) {
  if (id === 'rotating') return 'Rotating 5%';
  return CATEGORIES.find(c => c.id === id)?.label || id;
}

export function trim(n) {
  return Number(Number(n).toFixed(2)).toString();
}

// What-if: yearly gain from adding `card` to the user's wallet, given monthly spend per category.
export function whatIf(card, spend, settings) {
  const mine = myCards(settings).filter(c => c.id !== card.id);
  let gain = 0;
  const rows = [];
  for (const [cat, monthly] of Object.entries(spend)) {
    const m = Number(monthly);
    if (!(m > 0)) continue;
    const cur = rank(cat, { cards: mine }, settings).ranked.filter(r => !r.prefer)[0];
    const add = rank(cat, { cards: [card] }, settings).ranked[0];
    const curC = cur ? cur.cents : 0;
    const newC = add ? add.cents : 0;
    const yearly = Math.max(0, newC - curC) * m * 12 / 100;
    gain += yearly;
    rows.push({ cat, monthly: m, cur, curC, newC, wins: newC > curC, yearly });
  }
  return { rows, gain, net: gain - (Number(card.annualFee) || 0) };
}
