import { offerPageTask } from './page.js';

// Banks we recognise. The extension has no standing access to any site: it can only act on the
// tab you clicked it on (Chrome's activeTab permission), and only when you press a button here.
const BANKS = [
  { id: 'chase', name: 'Chase', host: /(^|\.)chase\.com$/, hint: 'Open Chase Offers → "All" (shows every offer for the card picked on the Offers page). Each Chase card has its own offers: switch the card and run again.' },
  { id: 'citi', name: 'Citi', host: /(^|\.)citi\.com$/, hint: 'Open Citi Merchant Offers. Note: Citi dining offers come from Rewards Network; enrolling can unlink this card from other Rewards Network programs (e.g. airline dining programs).' },
  { id: 'capitalone', name: 'Capital One', host: /(^|\.)capitalone(offers)?\.com$/, hint: 'Capital One Offers usually need no activation: shop through the offer link.' },
  { id: 'pnc', name: 'PNC', host: /(^|\.)pnc\.com$/, hint: 'Open PNC purchase payback offers.' },
  { id: 'amex', name: 'American Express', host: /(^|\.)americanexpress\.com$/, hint: 'Open Amex Offers (Offers → See all).' },
  { id: 'bofa', name: 'Bank of America', host: /(^|\.)bankofamerica\.com$/, hint: 'Open BankAmeriDeals.' },
  { id: 'wellsfargo', name: 'Wells Fargo', host: /(^|\.)wellsfargo\.com$/, hint: 'Open My Wells Fargo Deals.' },
];

const $ = sel => document.querySelector(sel);
const main = $('#main');
let tab, bank, busy = false;

function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else el[k] = v;
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  return el;
}

const today = () => new Date().toISOString().slice(0, 10);
const daysUntil = d => Math.round((new Date(d) - new Date(today())) / 86400000);
const keyOf = (bankId, o, acct) => `${bankId}|${acct || ''}|${o.merchant.toLowerCase()}|${o.value.toLowerCase()}`;

async function getStore() { return (await chrome.storage.local.get('offers')).offers || {}; }

// Merge a scan into saved offers. Offers from this bank that are no longer on the page are marked gone.
// Chase lists offers per card, so offers are also grouped by a scrambled card tag (acct) when the page has one.
async function mergeScan(bankId, list, acct = null) {
  const all = await getStore();
  const seenNow = new Set();
  acct = typeof acct === 'string' && /^card-[a-z0-9]{1,6}$/.test(acct) ? acct : null;
  for (const o of list) {
    const k = keyOf(bankId, o, acct);
    seenNow.add(k);
    const prev = all[k] || { firstSeen: today() };
    all[k] = { ...prev, bank: bankId, acct, merchant: o.merchant.slice(0, 60), value: o.value.slice(0, 40), expires: o.expires || prev.expires || null,
      added: o.added || prev.added || false, addedOn: o.justAdded ? today() : prev.addedOn || null, lastSeen: today(), gone: false };
  }
  for (const [k, o] of Object.entries(all)) {
    if (o.bank === bankId && (o.acct || null) === acct && !seenNow.has(k)) o.gone = true;
    if (k.split('|').length === 3) delete all[k]; // pre-0.3 keys: rebuilt on the next scan
    if (o.expires && daysUntil(o.expires) < -30) delete all[k]; // tidy old expired offers
  }
  await chrome.storage.local.set({ offers: all });
  return all;
}

async function run(mode, confirmAfter = false) {
  if (busy || !bank || !tab?.id) return;
  busy = true; render({ status: mode === 'activate' ? 'Activating… keep this popup open. This goes slowly on purpose.' : 'Reading the page…' });
  try {
    const [res] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: offerPageTask, args: [mode, {}] });
    const r = res?.result;
    if (!r) throw new Error('No result from the page.');
    if (mode === 'diagnose') { busy = false; return render({ diag: r }); }
    await mergeScan(bank.id, r.offers, r.acct);
    const open = r.offers.filter(o => !o.added).length;
    busy = false;
    render({ status: mode === 'activate' ? `✓ Activated ${r.clicked} offer${r.clicked === 1 ? '' : 's'}.${r.tried > r.clicked ? ` ${r.tried - r.clicked} didn't stick; run Activate all again.` : ''}` : `Found ${r.offers.length} offers, ${open} not added yet.`, canActivate: open, toAdd: r.offers.filter(o => o.canAdd && !o.added).map(o => o.merchant), confirm: confirmAfter && open > 0 });
  } catch (e) {
    busy = false;
    render({ error: `Couldn't read this page: ${e.message}` });
  }
}

async function render(state = {}) {
  const all = await getStore();
  const mine = Object.values(all).filter(o => !o.gone).sort((a, b) => (a.expires || '9999').localeCompare(b.expires || '9999'));
  $('#bank').textContent = bank ? `· ${bank.name}` : '';
  main.replaceChildren(...[
    !bank ? h('p', {}, 'Open your bank\'s offers page, then click this extension again. Supported: ', BANKS.map(b => b.name).join(', '), '.')
      : h('div', {},
        h('p', { class: 'muted small' }, bank.hint),
        h('div', {},
          h('button', { onclick: () => run('scan'), disabled: busy }, 'Scan offers'),
          h('button', { class: 'primary', disabled: busy, onclick: () => {
            if (!state.confirm) return run('scan', true);
            run('activate');
          } }, state.confirm ? `Yes, add ${state.canActivate} offers` : 'Activate all'),
          h('button', { onclick: () => run('diagnose'), disabled: busy, title: 'Reads page structure only. Clicks nothing.' }, 'Test page')),
        state.confirm ? h('p', { class: 'small muted' }, `Will add ${(state.toAdd || []).length}: ${(state.toAdd || []).slice(0, 8).join(', ')}${(state.toAdd || []).length > 8 ? ` and ${state.toAdd.length - 8} more` : ''}. One click every few seconds (about ${Math.ceil((state.toAdd || []).length * 5 / 60)} min), on this tab only. Keep this popup open.`) : null),
    state.status ? h('p', { class: 'ok' }, state.status) : null,
    state.error ? h('p', { class: 'warn' }, state.error) : null,
    state.diag ? viewDiag(state.diag) : null,
    state.exportText ? h('textarea', { readOnly: true, value: state.exportText, onfocus: e => e.target.select() }) : null,
    h('h3', {}, `Saved offers (${mine.length})`),
    mine.length ? h('ul', {}, mine.map(o => {
      const d = o.expires ? daysUntil(o.expires) : null;
      return h('li', { class: d != null && d <= 7 ? 'soon' : '' },
        h('span', { class: 'exp small' }, o.expires ? (d < 0 ? 'expired' : `${d}d left`) : 'no date'),
        h('b', {}, o.merchant), ` · ${o.value} `, h('span', { class: 'muted small' }, `${o.bank}${o.added ? ' · added' : ''}`));
    })) : h('p', { class: 'muted small' }, 'Nothing saved yet.'),
    h('div', {},
      h('button', { class: 'primary', onclick: sendToApp, disabled: !mine.length, title: mine.length ? 'Opens the Card Rewards app with these offers' : 'Scan a bank first' }, mine.length ? `Save ${mine.length} offers to Sheet` : 'Save to Sheet (scan first)'),
      h('button', { onclick: exportOffers, disabled: !mine.length }, 'Copy'),
      h('button', { class: 'danger', onclick: async () => { await chrome.storage.local.remove('offers'); render({ status: 'Cleared.' }); } }, 'Clear saved')),
    h('p', { class: 'muted small' }, 'Saved on this computer. "Save to Sheet" opens your Card Rewards app in a new tab with these offers; nothing else leaves this computer.')].filter(Boolean));
}

function viewDiag(d) {
  const text = JSON.stringify(d, null, 1);
  return h('div', {},
    h('h3', {}, 'Page test (nothing was clicked)'),
    h('p', { class: 'small' }, `Found ${d.offersFound} offer tiles. If that's wrong, copy this and send it to Claude. Read it first: it should hold only button labels and offer names.`),
    h('textarea', { readOnly: true, value: text }),
    h('button', { onclick: () => navigator.clipboard.writeText(text) }, 'Copy test result'));
}

// Hand offers to the Card Rewards app. They travel in the part of the address after '#', which the
// browser never sends to any server. The app asks before saving them and then syncs to the Sheet.
const APP_SYNC_URL = 'https://brettgil.github.io/card-rewards/sync.html';
async function sendToApp() {
  const all = await getStore();
  const list = Object.values(all).filter(o => !o.gone).map(({ bank, merchant, value, expires, added }) => ({ bank, merchant, value, expires, added }));
  const bytes = new TextEncoder().encode(JSON.stringify(list));
  let bin = ''; for (const b of bytes) bin += String.fromCharCode(b);
  const data = btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  await chrome.tabs.create({ url: `${APP_SYNC_URL}#offers=${data}` });
}

async function exportOffers() {
  const all = await getStore();
  const list = Object.values(all).filter(o => !o.gone).map(({ bank, merchant, value, expires, added }) => ({ bank, merchant, value, expires, added }));
  const text = JSON.stringify(list);
  let copied = false;
  try { await navigator.clipboard.writeText(text); copied = true; } catch { /* clipboard blocked: show the text instead */ }
  render({ status: copied ? `✓ Copied ${list.length} offers to your clipboard.` : null, error: copied ? null : 'Couldn\'t reach the clipboard. Select the text below and copy it.', exportText: text });
}

(async () => {
  [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  let host = '';
  try { host = new URL(tab?.url || '').hostname; } catch { /* not a web page */ }
  bank = BANKS.find(b => b.host.test(host)) || null;
  render();
})();
