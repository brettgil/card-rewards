// Pure merge logic for Google Sheet sync (no network here, so it can be tested).
// Each part (wallet settings, each perk, each bank's offers) is compared with what both sides had at the last
// sync: whichever side changed wins. If both changed the same part, this device's version is kept.
// On a device's first sync the Sheet's version is used (unless the Sheet is still empty).

// JSON with sorted keys, so the same data always gives the same text.
export function stable(v) {
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v).sort().map(k => `${JSON.stringify(k)}:${stable(v[k])}`).join(',')}}`;
  return JSON.stringify(v ?? null);
}

export function hash(v) {
  const s = stable(v);
  let h1 = 5381, h2 = 52711;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); h1 = (h1 * 33) ^ c; h2 = (h2 * 33) ^ c; }
  return (h1 >>> 0).toString(36) + (h2 >>> 0).toString(36);
}

const byBank = offers => offers.reduce((m, o) => ((m[o.bank] ||= []).push(o), m), {});
const sortOffers = list => [...list].sort((a, b) => stable(a).localeCompare(stable(b)));

// Pick between local and remote for one part. base = hash at last sync (undefined if never synced).
function pick(localVal, remoteVal, base, conflicts, name) {
  if (remoteVal === undefined) return localVal;
  if (localVal === undefined) return remoteVal;
  const L = hash(localVal), R = hash(remoteVal);
  if (L === R) return localVal;
  if (base !== undefined && L === base) return remoteVal; // only the Sheet changed
  if (base !== undefined && R === base) return localVal; // only this device changed
  if (base === undefined) return remoteVal; // this device's first sync: the Sheet is the starting point
  conflicts.push(name);
  return localVal;
}

// local, remote: { settings, perks, offers } (already sanitized). last: hashes from the previous sync or {}.
export function mergeState(local, remote, last = {}) {
  const conflicts = [];
  const lastPerks = last.perks || {}, lastOffers = last.offers || {};
  const remoteEmpty = !remote || (!remote.settings && !remote.perks && !remote.offers);

  // A Sheet with no cards yet (for example made from a computer that had none) never empties this device's wallet.
  const noCards = v => !v || (!(v.mine || []).length && !(v.custom || []).length);
  const settings = remoteEmpty || (last.settings === undefined && noCards(remote.settings))
    ? local.settings : pick(local.settings, remote.settings, last.settings, conflicts, 'cards');

  const perks = {};
  const remotePerks = remote?.perks && typeof remote.perks === 'object' ? remote.perks : null;
  const perkIds = new Set([...Object.keys(local.perks || {}), ...Object.keys(remotePerks || {})]);
  for (const id of perkIds) {
    const lv = local.perks?.[id];
    // Unticked on the other device (gone from the Sheet) and unchanged here: stays unticked.
    if (remotePerks && !(id in remotePerks) && lastPerks[id] !== undefined && lv !== undefined && hash(lv) === lastPerks[id]) continue;
    const v = pick(lv, remotePerks?.[id], lastPerks[id], conflicts, `perk ${id}`);
    if (v && Object.keys(v).length) perks[id] = v;
  }

  const L = byBank(local.offers || []), R = byBank(remote?.offers || []);
  const offers = [];
  for (const bank of new Set([...Object.keys(L), ...Object.keys(R)])) {
    const lv = L[bank] ? sortOffers(L[bank]) : undefined;
    const rv = R[bank] ? sortOffers(R[bank]) : undefined;
    // A bank the other side cleared since the last sync stays cleared.
    if (lv && !rv && lastOffers[bank] === hash(lv) && Array.isArray(remote?.offers)) continue;
    if (rv && !lv && lastOffers[bank] === hash(rv)) continue;
    offers.push(...pick(lv, rv, lastOffers[bank], conflicts, `${bank} offers`));
  }

  const result = { settings, perks, offers };
  return { result, conflicts: [...new Set(conflicts)], last: snapshot(result) };
}

export function snapshot(s) {
  const perks = {}; for (const [id, v] of Object.entries(s.perks || {})) perks[id] = hash(v);
  const offers = {}; for (const [b, list] of Object.entries(byBank(s.offers || []))) offers[b] = hash(sortOffers(list));
  return { settings: hash(s.settings), perks, offers };
}

// Sheet layout: tab "data", rows of [part, index, text]. Text is split so no cell passes Sheets' 50,000 limit.
const CHUNK = 40000;
export function toRows(s) {
  const body = [], counts = {};
  for (const part of ['settings', 'perks', 'offers']) {
    const text = JSON.stringify(s[part] ?? null);
    counts[part] = Math.max(1, Math.ceil(text.length / CHUNK));
    for (let i = 0; i < counts[part]; i++) body.push([part, String(i), text.slice(i * CHUNK, (i + 1) * CHUNK)]);
  }
  // The first row says how many pieces each part has, so leftover rows from an older, longer write are ignored.
  return [['card-rewards sync', JSON.stringify(counts), 'Do not edit this tab by hand.'], ...body];
}

export function fromRows(rows) {
  if (!Array.isArray(rows) || !rows.length) return null;
  let counts = {};
  try { counts = JSON.parse(rows[0]?.[1]); } catch { /* older layout */ }
  if (!counts || typeof counts !== 'object') counts = {};
  const parts = {};
  for (const r of rows.slice(1)) {
    if (!Array.isArray(r) || !['settings', 'perks', 'offers'].includes(r[0])) continue;
    const i = Number(r[1]);
    const max = Number.isInteger(counts[r[0]]) ? Math.min(counts[r[0]], 200) : 200;
    if (!Number.isInteger(i) || i < 0 || i >= max) continue;
    (parts[r[0]] ||= [])[i] = typeof r[2] === 'string' ? r[2] : '';
  }
  const out = {};
  for (const [k, list] of Object.entries(parts)) {
    try { const v = JSON.parse(list.join('')); if (v !== null) out[k] = v; } catch { /* ignore a damaged part */ }
  }
  return out;
}
