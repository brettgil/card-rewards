// This function is injected ONLY into the tab you clicked the extension on, and only when you press a button.
// It must be self-contained (no imports). It never reads balances or account numbers: it only looks inside
// elements that look like offer tiles (they mention "% back", "$ back", "cash back", etc.).
// mode: 'scan' (read only), 'activate' (click add/activate buttons), 'diagnose' (describe page structure, no clicks)
export async function offerPageTask(mode, opts) {
  const MAX_CLICKS = 150;
  const VALUE_RE = /(\d+(?:\.\d+)?\s?%|\$\s?\d+(?:\.\d{2})?|\d+(?:,\d{3})*\s?(?:points|pts|miles))\s*(?:cash\s*)?(?:back|off|bonus|statement credit)?/i;
  const OFFERISH_RE = /(%\s*back|\$\s?\d+\s*back|cash\s*back|statement credit|back on|off your purchase|earn \d)/i;
  const ADD_RE = /^\s*(add offer|add to card|activate|activate offer|enroll|enroll now|save offer|load offer|\+\s*add offer)\s*$/i;
  const ADD_LABEL_RE = /\b(add|activate|enroll)\b[^.]{0,40}\b(offer|deal|to card)\b/i;
  const TILE_DANGER_RE = /account number|payee|transfer|authorized user|autopay|card ending|ending in|pay (?:your )?bill|make a payment|available credit|current balance|credit limit/i;
  const DONE_RE = /\b(added|activated|enrolled|saved|loaded)\b|✓|check/i;
  const DANGER_RE = /account|payee|payment|transfer|authorized|user|card number|address|phone|email|password|alert|autopay|statement|limit|dispute|lock|report/i;
  const EXP_RES = [
    /exp(?:ires|iring|\.)?\s*(?:on)?\s*:?\s*(\d{1,2}\/\d{1,2}(?:\/\d{2,4})?)/i,
    /exp(?:ires|iring|\.)?\s*(?:on)?\s*:?\s*((?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d{1,2}(?:,?\s*\d{4})?)/i,
    /(?:valid|good)\s+(?:through|thru|until)\s+(\d{1,2}\/\d{1,2}(?:\/\d{2,4})?|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d{1,2}(?:,?\s*\d{4})?)/i,
    /(?:ends|ending)\s*(?:on)?\s*:?\s*(\d{1,2}\/\d{1,2}(?:\/\d{2,4})?|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d{1,2}(?:,?\s*\d{4})?)/i,
    /(\d{1,3})\s*d(?:ays?)?\s+(?:left|remaining)/i,
    /(?:expires|ends)\s+in\s+(\d{1,3})\s+days?/i,
  ];

  const sleep = ms => new Promise(r => setTimeout(r, ms));
  // Which card these offers belong to (Chase lists offers per card). Only a short scrambled tag of the
  // page's account id is kept, never the id itself or any card number.
  const acctTag = () => {
    const q = (location.hash.split('?')[1] || location.search.slice(1));
    const id = new URLSearchParams(q).get('accountId');
    if (!id) return null;
    let h = 5381; for (const c of id) h = ((h * 33) ^ c.charCodeAt(0)) >>> 0;
    return `card-${(h % 1679616).toString(36)}`;
  };
  const visible = el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden'; };
  const labelOf = el => `${el.getAttribute('aria-label') || ''} ${el.textContent || ''}`.replace(/\s+/g, ' ').trim();

  // All elements, including inside open shadow roots (some bank pages use web components).
  function* walk(root) {
    const it = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
    for (let n = it.currentNode; n; n = it.nextNode()) {
      if (n.nodeType === 1) { yield n; if (n.shadowRoot) yield* walk(n.shadowRoot); }
    }
  }

  // Smallest ancestor that looks like a single offer tile.
  function tileFor(btn) {
    let el = btn;
    for (let i = 0; i < 8 && el; i++) {
      el = el.parentElement || el.getRootNode()?.host;
      if (!el) break;
      const t = (el.innerText || el.textContent || '').trim();
      if (t.length > 600) return null;
      if (OFFERISH_RE.test(t)) return el; // must mention 'back'/'credit', not just a dollar amount
    }
    return null;
  }

  function parseExpiry(text) {
    for (const re of EXP_RES) {
      const m = text.match(re);
      if (!m) continue;
      if (/\d\s*d(ays?)?\b|days?/i.test(m[0]) && /^\d{1,3}$/.test(m[1])) { const d = new Date(); d.setDate(d.getDate() + Number(m[1])); return d.toISOString().slice(0, 10); }
      let s = m[1];
      if (/^\d{1,2}\/\d{1,2}$/.test(s)) s += `/${new Date().getFullYear()}`;
      if (/^[a-z]+\.?\s+\d{1,2}$/i.test(s)) s += ` ${new Date().getFullYear()}`;
      const d = new Date(s.replace(/\/(\d{2})$/, '/20$1'));
      if (!isNaN(d)) return d.toISOString().slice(0, 10);
    }
    return null;
  }

  function parseTile(tile) {
    const lines = (tile.innerText || tile.textContent || '').split('\n').map(s => s.trim()).filter(Boolean);
    const text = lines.join(' ');
    const value = (text.match(VALUE_RE) || [''])[0].trim();
    const img = tile.querySelector('img[alt]');
    const merchant = (img?.alt?.trim() && img.alt.length < 60 && !/logo$/i.test(img.alt) ? img.alt.trim() : null)
      || lines.find(l => l.length > 1 && l.length < 50 && !VALUE_RE.test(l) && !/\d{3,}|ending|\*{2,}/i.test(l) && !/^(add|activate|enroll|\+|added|activated|new|expir|ends|offer|days)/i.test(l))
      || 'Unknown merchant';
    return { merchant: merchant.replace(/\s+logo$/i, ''), value, expires: parseExpiry(text), text: text.slice(0, 200) };
  }

  // Chase: each offer is one tile (data-testid="commerce-tile") whose label reads
  // "3 of 134 Viator 8% cash back Add offer". Clicking the tile adds the offer.
  const IS_CHASE = /(^|\.)chase\.com$/.test(location.hostname);
  function chaseCollect() {
    const offers = [];
    for (const el of document.querySelectorAll('[data-testid="commerce-tile"]')) {
      if (!visible(el) || el.closest('[role=dialog], [aria-modal=true]')) continue;
      const label = (el.getAttribute('aria-label') || '').replace(/\s+/g, ' ').replace(/^\d+ of \d+\s+/i, '').trim();
      if (!label || label.length > 160 || TILE_DANGER_RE.test(label)) continue;
      const vm = label.match(VALUE_RE);
      if (!vm) continue;
      const merchant = label.slice(0, vm.index).trim();
      if (!merchant || merchant.length > 60) continue;
      const canAdd = /\badd offer\s*$/i.test(label);
      offers.push({ merchant, value: vm[0].trim(), expires: parseExpiry(label), added: !canAdd, btn: canAdd ? el : null, text: label });
    }
    return offers;
  }

  // Find offer tiles via their add/activate buttons (and already-added badges).
  function collect() {
  if (IS_CHASE && document.querySelector('[data-testid="commerce-tile"]')) return chaseCollect();
  const seen = new Map();
  const offers = [];
  for (const el of walk(document)) {
    const isBtn = el.tagName === 'BUTTON' || el.getAttribute('role') === 'button'; // never links: they can navigate away
    if (!isBtn || !visible(el)) continue;
    const label = labelOf(el);
    if (label.length > 80 || DANGER_RE.test(label)) continue;
    if (el.closest('[role=dialog], [aria-modal=true], .cds-modal')) continue; // popups (e.g. 'You might also like') are not the main list
    if (el.disabled || el.form || el.closest('form') || el.closest('a') || el.getAttribute('aria-haspopup')) continue;
    const add = ADD_RE.test(el.textContent || '') || ADD_LABEL_RE.test(el.getAttribute('aria-label') || '');
    const done = !add && DONE_RE.test(label) && label.length < 40;
    if (!add && !done) continue;
    const tile = tileFor(el);
    if (!tile) continue;
    const tileText = tile.innerText || tile.textContent || '';
    if (TILE_DANGER_RE.test(tileText) || !VALUE_RE.test(tileText)) continue;
    if (seen.has(tile)) { seen.get(tile).btn = null; seen.get(tile).ambiguous = true; continue; } // two add buttons in one tile: don't guess
    const offer = { ...parseTile(tile), added: done, btn: add ? el : null };
    const named = (el.getAttribute('aria-label') || '').match(/offer (?:for|from|at)\s+(.{2,60})$/i);
    if (named) offer.merchant = named[1].trim();
    seen.set(tile, offer);
    offers.push(offer);
  }
  return offers;
  }

  // Many offer pages (e.g. Citi) lazy-load more tiles as you scroll down gradually. Step down the page
  // until we reach the bottom and the number of buttons stops growing.
  let offers = collect();
  if (mode !== 'diagnose') {
    const startY = window.scrollY;
    const btnCount = () => document.querySelectorAll('button, [role=button]').length;
    const atBottom = () => window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 50;
    window.scrollTo(0, 0);
    await sleep(500);
    for (let i = 0, stable = 0, last = btnCount(); i < 300 && stable < 4; i++) {
      window.scrollBy(0, Math.round(window.innerHeight * 0.8));
      await sleep(700);
      const n = btnCount();
      stable = atBottom() && n === last ? stable + 1 : 0;
      last = n;
    }
    offers = collect();
    window.scrollTo(0, startY);
  }

  if (mode === 'diagnose') {
    // Structure only: button labels and tag/role/class names near offer-like text. No balances or account data.
    const buttons = [];
    for (const el of walk(document)) {
      const isBtn = el.tagName === 'BUTTON' || el.getAttribute('role') === 'button';
      if (!isBtn || !visible(el)) continue;
      const label = labelOf(el).slice(0, 50).replace(/\d/g, '#');
      if (!/add|activ|enroll|\+|offer|deal|added|save/i.test(label)) continue;
      const tile = tileFor(el);
      buttons.push({ label, tag: el.tagName.toLowerCase(), inOfferTile: !!tile });
      if (buttons.length >= 25) break;
    }
    return { host: location.hostname, chaseTiles: IS_CHASE ? document.querySelectorAll('[data-testid="commerce-tile"]').length : undefined, path: location.pathname.replace(/\d/g, '#'), hasHashRoute: !!location.hash, offersFound: offers.length,
      sample: offers.slice(0, 5).map(o => ({ merchant: o.merchant, value: o.value, expires: o.expires, added: o.added, ambiguous: !!o.ambiguous })),
      tileText: offers.slice(0, 2).map(o => o.text), buttons };
  }

  let clicked = 0;
  const done = new WeakSet(); const doneNames = new Set(); const modalExp = new Map();
  const readDialog = async () => {
    const dlg = [...document.querySelectorAll('[role=dialog], [aria-modal=true]')].find(visible);
    if (!dlg) return null;
    const exp = parseExpiry(dlg.innerText || '');
    const close = [...dlg.querySelectorAll('button')].find(b => /^(close|dismiss|done|ok|got it)$/i.test((b.getAttribute('aria-label') || b.textContent || '').trim()));
    if (close) close.click(); else document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await sleep(500);
    return exp;
  };
  if (mode === 'activate' && IS_CHASE && offers.some(o => o.btn)) {
    // Chase re-draws the list after each add (and may open the offer's page), so look the list up fresh each time.
    const waitFor = async (test, ms) => { for (let t = 0; t < ms; t += 250) { if (test()) return true; await sleep(250); } return false; };
    for (let i = 0; i < MAX_CLICKS + 20 && clicked < MAX_CLICKS; i++) {
      const o = chaseCollect().find(x => x.btn && !doneNames.has(`${x.merchant}|${x.value}`.toLowerCase()));
      if (!o) break;
      const nameKey = `${o.merchant}|${o.value}`.toLowerCase();
      doneNames.add(nameKey);
      o.btn.scrollIntoView({ block: 'center' });
      await sleep(600 + Math.random() * 900);
      if (!o.btn.isConnected) continue;
      const before = location.href;
      // The tile is a link to "/#": stop the browser following it; Chase's own click handler still runs.
      o.btn.addEventListener('click', e => e.preventDefault(), { once: true });
      o.btn.click();
      clicked++;
      await sleep(1800);
      if (location.href !== before) {
        // Opened the offer's own page: read its end date, then go back to the list.
        await sleep(1500);
        const main = document.querySelector('main, [role=main]') || document.body;
        const exp = parseExpiry(main.innerText || '');
        if (exp) modalExp.set(nameKey, exp);
        history.back();
        await waitFor(() => document.querySelector('[data-testid="commerce-tile"]'), 10000);
        await sleep(800);
      } else {
        const exp = await readDialog();
        if (exp) modalExp.set(nameKey, exp);
      }
      await sleep(1500 + Math.random() * 2500); // human pace
    }
    offers = chaseCollect();
    const seenNow = new Set(offers.map(o => `${o.merchant}|${o.value}`.toLowerCase()));
    for (const o of offers) {
      const k = `${o.merchant}|${o.value}`.toLowerCase();
      if (doneNames.has(k)) { o.justAdded = !o.btn; if (modalExp.has(k)) o.expires = modalExp.get(k); }
    }
    const confirmed = offers.filter(o => o.justAdded).length;
    return { host: location.hostname, acct: acctTag(), clicked: confirmed, tried: clicked, stillOpen: offers.filter(o => o.btn).length, seen: seenNow.size,
      offers: offers.map(({ btn, ambiguous, text, ...o }) => ({ ...o, canAdd: !!btn })) };
  }
  if (mode === 'activate') {
    for (let pass = 0; pass < 3; pass++) {
    const before = clicked;
    for (const o of offers) {
      const nameKey = `${o.merchant}|${o.value}`.toLowerCase();
      if (!o.btn || o.added || clicked >= MAX_CLICKS || done.has(o.btn) || doneNames.has(nameKey)) continue;
      o.btn.scrollIntoView({ block: 'center' });
      await sleep(600 + Math.random() * 900);
      if (!o.btn.isConnected) continue;
      o.btn.click();
      done.add(o.btn); doneNames.add(nameKey);
      clicked++;
      o.added = true;
      o.justAdded = true;
      // Some banks (e.g. Citi) open a details popup after enrolling: read its expiry date, then close it.
      await sleep(1200);
      const exp = await readDialog();
      if (exp) { o.expires = exp; modalExp.set(nameKey, exp); }
      await sleep(1500 + Math.random() * 2500); // human pace
    }
    if (clicked === before) break;
    offers = collect(); // lists that recycle tiles: pick up any we couldn't reach
    }
    for (const o of offers) {
      const k = `${o.merchant}|${o.value}`.toLowerCase();
      if (doneNames.has(k)) { o.added = true; o.justAdded = true; }
      if (modalExp.has(k)) o.expires = modalExp.get(k);
    }
  }
  return { host: location.hostname, acct: acctTag(), clicked, offers: offers.map(({ btn, ambiguous, text, ...o }) => ({ ...o, canAdd: !!btn })) };
}
