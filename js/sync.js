// Google Sheet sync page. Runs only on sync.html, which is the only page allowed to load Google's
// sign-in and file-picker scripts. Sign-in tokens live in memory only and are never saved.
import * as store from './store.js';
import { mergeState, toRows, fromRows, snapshot } from './syncmerge.js';
import { parseOffers, mergeOffers, BANKS } from './offers.js';

if (window.top !== window.self) { document.documentElement.replaceChildren(); throw new Error('framed'); }

const CFG_KEY = 'card-rewards.sync';
const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const SHEETS = 'https://sheets.googleapis.com/v4/spreadsheets';
const RE = {
  clientId: /^[0-9]{6,20}-[a-z0-9]{16,40}\.apps\.googleusercontent\.com$/,
  apiKey: /^AIza[0-9A-Za-z_-]{35}$/,
  project: /^[0-9]{6,15}$/,
  sheetId: /^[0-9A-Za-z_-]{30,80}$/,
};

function loadCfg() {
  try {
    const c = JSON.parse(localStorage.getItem(CFG_KEY) || '{}');
    const out = {};
    for (const k of Object.keys(RE)) if (typeof c[k] === 'string' && RE[k].test(c[k])) out[k] = c[k];
    out.last = c.last && typeof c.last === 'object' ? c.last : {};
    out.syncedAt = typeof c.syncedAt === 'string' ? c.syncedAt.slice(0, 30) : null;
    return out;
  } catch { return { last: {} }; }
}
const saveCfg = () => localStorage.setItem(CFG_KEY, JSON.stringify(cfg));
let cfg = loadCfg();
let token = null, tokenExp = 0, busy = false;
const ui = { msg: '', ok: false, setupOpen: false };

// A setup link carries the four IDs in the part after '#', which browsers never send to any server.
// It is never applied silently: the person must confirm it (a link from anyone else could point at their Sheet).
function parseSetup(text) {
  const m = String(text || '').trim().match(/#setup=([A-Za-z0-9_-]+={0,2})$/);
  if (!m) throw new Error('bad');
  const d = JSON.parse(atob(m[1].replace(/-/g, '+').replace(/_/g, '/')));
  const next = { clientId: d.c, apiKey: d.k, project: d.p, sheetId: d.s };
  if (!Object.entries(RE).every(([k, re]) => typeof next[k] === 'string' && re.test(next[k]))) throw new Error('bad');
  return next;
}

(function readSetupLink() {
  if (!location.hash.startsWith('#setup=')) return;
  const hash = location.hash;
  history.replaceState(null, '', location.pathname);
  try { ui.pendingSetup = parseSetup(hash); } catch { ui.msg = 'That setup link is damaged. Ask for a new one.'; }
})();

// Offers handed over by the extension ("Save to Sheet"), also after '#'. Checked like a paste, and only
// saved after the person confirms.
(function readOffersLink() {
  if (!location.hash.startsWith('#offers=')) return;
  const raw = location.hash.slice(8);
  history.replaceState(null, '', location.pathname);
  try {
    if (!/^[A-Za-z0-9_-]{1,1400000}$/.test(raw)) throw new Error('bad');
    const b64 = raw.replace(/-/g, '+').replace(/_/g, '/');
    const bin = atob(b64 + '='.repeat((4 - b64.length % 4) % 4));
    const text = new TextDecoder().decode(Uint8Array.from(bin, c => c.charCodeAt(0)));
    const { offers, error } = parseOffers(text);
    if (error) throw new Error(error);
    ui.pendingOffers = offers;
  } catch { ui.msg = 'Those offers could not be read. Click "Save to Sheet" in the extension again.'; }
})();

function applyOffers() {
  const offers = ui.pendingOffers; ui.pendingOffers = null;
  const s = store.load();
  s.offers = mergeOffers(s.offers, offers);
  s.offersAt = new Date().toISOString().slice(0, 10);
  store.save(s);
  sync();
}

function applySetup() {
  const next = ui.pendingSetup; ui.pendingSetup = null;
  if (cfg.sheetId !== next.sheetId) { cfg.last = {}; cfg.syncedAt = null; }
  Object.assign(cfg, next); saveCfg();
  ui.msg = '✓ Setup saved on this device. Now tap "Sign in and sync".'; ui.ok = true; render();
}

function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) { if (typeof v !== 'function') throw new TypeError(k); el.addEventListener(k.slice(2), v); }
    else if (k === 'class') el.className = v;
    else if (k in el) el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  return el;
}

// Load a Google script once, only from Google's own addresses (also enforced by this page's CSP).
const loaded = {};
function loadScript(src) {
  if (!/^https:\/\/(accounts\.google\.com\/gsi\/client|apis\.google\.com\/js\/api\.js)$/.test(src)) throw new Error('blocked script');
  return loaded[src] ||= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src; s.async = true; s.onload = resolve; s.onerror = () => reject(new Error('Could not load Google sign-in. Check your connection.'));
    document.head.append(s);
  });
}

async function getToken() {
  if (token && Date.now() < tokenExp - 60000) return token;
  await loadScript('https://accounts.google.com/gsi/client');
  return new Promise((resolve, reject) => {
    const client = google.accounts.oauth2.initTokenClient({
      client_id: cfg.clientId, scope: SCOPE,
      callback: r => {
        if (r.error || !r.access_token) return reject(new Error(r.error_description || r.error || 'Sign-in was cancelled.'));
        if (!google.accounts.oauth2.hasGrantedAllScopes(r, SCOPE)) return reject(new Error('Google access was not allowed.'));
        token = r.access_token; tokenExp = Date.now() + (Number(r.expires_in) || 3600) * 1000; resolve(token);
      },
      error_callback: e => reject(new Error(e?.type === 'popup_closed' ? 'Sign-in window was closed.' : 'Sign-in failed. Allow pop-ups for this site and try again.')),
    });
    client.requestAccessToken({ prompt: '' });
  });
}

async function api(url, opts = {}) {
  const t = await getToken();
  const r = await fetch(url, { ...opts, headers: { Authorization: `Bearer ${t}`, 'Content-Type': 'application/json' }, referrerPolicy: 'no-referrer', credentials: 'omit' });
  if (r.status === 401) { token = null; throw new Error('Google sign-in expired. Tap sync again.'); }
  if (r.status === 403 || r.status === 404) { const e = new Error('no-access'); e.status = r.status; throw e; }
  if (!r.ok) throw new Error(`Google Sheets error ${r.status}.`);
  return r.status === 204 ? null : r.json();
}

async function createSheet() {
  const res = await api(SHEETS, { method: 'POST', body: JSON.stringify({
    properties: { title: 'Card Rewards sync' },
    sheets: [{ properties: { title: 'data' } }, { properties: { title: 'Offers' } }],
  }) });
  if (!RE.sheetId.test(res?.spreadsheetId || '')) throw new Error('Google returned an unexpected answer.');
  cfg.sheetId = res.spreadsheetId; cfg.last = {}; cfg.picked = true; saveCfg();
}

// Google's file chooser: lets this device's Google account give the app access to the shared Sheet.
async function pickSheet() {
  const t = await getToken();
  await loadScript('https://apis.google.com/js/api.js');
  await new Promise((res, rej) => gapi.load('picker', { callback: res, onerror: () => rej(new Error('Could not load the file chooser.')) }));
  return new Promise((resolve, reject) => {
    const view = new google.picker.DocsView(google.picker.ViewId.SPREADSHEETS).setMode(google.picker.DocsViewMode.LIST);
    if (cfg.sheetId) view.setFileIds(cfg.sheetId);
    const picker = new google.picker.PickerBuilder()
      .addView(view).setOAuthToken(t).setDeveloperKey(cfg.apiKey).setAppId(cfg.project)
      .setTitle('Pick "Card Rewards sync"')
      .setCallback(d => {
        if (d.action === google.picker.Action.PICKED) {
          const id = d.docs?.[0]?.id;
          if (!RE.sheetId.test(id || '')) return reject(new Error('That file can\'t be used.'));
          if (cfg.sheetId !== id) cfg.last = {};
          cfg.sheetId = id; cfg.picked = true; saveCfg(); resolve(id);
        } else if (d.action === google.picker.Action.CANCEL) reject(new Error('No Sheet picked.'));
      }).build();
    picker.setVisible(true);
  });
}

const range = tab => encodeURIComponent(`${tab}!A1:Z`);

async function readRemote() {
  const r = await api(`${SHEETS}/${cfg.sheetId}/values/${range('data')}?majorDimension=ROWS&valueRenderOption=UNFORMATTED_VALUE`);
  const parts = fromRows(r?.values || []);
  if (!parts || !Object.keys(parts).length) return null;
  const clean = store.sanitize({ settings: parts.settings, perks: parts.perks, offers: parts.offers });
  return { settings: parts.settings ? clean.settings : undefined, perks: parts.perks ? clean.perks : undefined, offers: parts.offers ? clean.offers : undefined };
}

// Spreadsheet apps run cells starting with = + - @ as formulas when exported; put a space in front.
const safeCell = v => (/^[=+\-@\t\r]/.test(v) ? ` ${v}` : v);

async function writeRemote(s) {
  const dataRows = toRows(s);
  const offerRows = [['Bank', 'Merchant', 'Offer', 'Ends', 'Added'], ...s.offers.map(o => [o.bank, safeCell(o.merchant), safeCell(o.value), o.expires || '', o.added ? 'yes' : 'no'])];
  // Write first (RAW: stored as typed, never run as a formula), then clear rows left over below. If the clear
  // fails, the first row's piece counts make the leftovers harmless.
  await api(`${SHEETS}/${cfg.sheetId}/values:batchUpdate`, { method: 'POST', body: JSON.stringify({
    valueInputOption: 'RAW',
    data: [{ range: 'data!A1', values: dataRows }, { range: 'Offers!A1', values: offerRows }],
  }) });
  await api(`${SHEETS}/${cfg.sheetId}/values:batchClear`, { method: 'POST', body: JSON.stringify({
    ranges: [`data!A${dataRows.length + 1}:Z`, `Offers!A${offerRows.length + 1}:Z`],
  }) });
}

async function sync() {
  if (busy) return;
  busy = true; ui.msg = 'Signing in…'; ui.ok = false; render();
  try {
    if (!cfg.sheetId) { ui.msg = 'Creating your Sheet…'; render(); await createSheet(); }
    let remote;
    try { remote = await readRemote(); }
    catch (e) {
      if (!e.status) throw e;
      ui.msg = 'Pick the shared "Card Rewards sync" Sheet so this device can use it.'; render();
      await pickSheet();
      remote = await readRemote();
    }
    const local = store.load();
    const firstHere = !cfg.last?.settings;
    const hasLocal = local.settings.mine.length || local.settings.custom.length || local.offers.length;
    if (firstHere && remote && !ui.confirmed) {
      // First sync on this device with a Sheet that already has data: show which Sheet, and ask first.
      const meta = await api(`${SHEETS}/${cfg.sheetId}?fields=properties.title`);
      ui.confirm = { title: String(meta?.properties?.title || 'Untitled').slice(0, 100), cards: (remote.settings?.mine.length || 0) + (remote.settings?.custom.length || 0), offers: remote.offers?.length || 0, hasLocal };
      ui.msg = ''; return;
    }
    ui.confirmed = false; ui.confirm = null;
    ui.msg = 'Syncing…'; render();
    const { result, conflicts, last } = mergeState(local, remote || {}, cfg.last);
    const next = { ...local, settings: result.settings, perks: result.perks, offers: result.offers };
    if (result.offers.length && JSON.stringify(result.offers) !== JSON.stringify(local.offers)) next.offersAt = new Date().toISOString().slice(0, 10);
    store.save(store.sanitize(next));
    await writeRemote(result);
    cfg.last = last; cfg.syncedAt = new Date().toLocaleString(); saveCfg();
    ui.ok = true;
    ui.msg = `✓ Synced. ${result.settings.mine.length + result.settings.custom.length} cards, ${result.offers.length} offers.`
      + (conflicts.length ? ` Changed on both devices, kept this one: ${conflicts.slice(0, 4).join(', ')}${conflicts.length > 4 ? '…' : ''}.` : '');
  } catch (e) {
    ui.msg = e.status ? 'This Google account can\'t open the Sheet. Make sure it was shared with you, then pick it again.' : e.message || 'Sync failed.';
  } finally { busy = false; render(); }
}

function setupLink() {
  const d = btoa(JSON.stringify({ c: cfg.clientId, k: cfg.apiKey, p: cfg.project, s: cfg.sheetId })).replace(/\+/g, '-').replace(/\//g, '_');
  return `${location.origin}${location.pathname}#setup=${d}`;
}

function viewSetup() {
  const f = {
    clientId: h('input', { type: 'text', placeholder: '…apps.googleusercontent.com', value: cfg.clientId || '', 'aria-label': 'OAuth client ID', autocomplete: 'off', spellcheck: false }),
    apiKey: h('input', { type: 'text', placeholder: 'AIza…', value: cfg.apiKey || '', 'aria-label': 'API key', autocomplete: 'off', spellcheck: false }),
    project: h('input', { type: 'text', inputMode: 'numeric', placeholder: 'Project number', value: cfg.project || '', 'aria-label': 'Project number', autocomplete: 'off' }),
  };
  const err = h('p', { class: 'warn small' });
  const save = () => {
    const v = Object.fromEntries(Object.entries(f).map(([k, el]) => [k, el.value.trim()]));
    const bad = Object.keys(v).find(k => !RE[k].test(v[k]));
    if (bad) { err.textContent = `That ${f[bad].getAttribute('aria-label')} doesn't look right.`; return; }
    Object.assign(cfg, v); saveCfg(); ui.setupOpen = false; ui.msg = '✓ Saved. Tap "Sign in and sync".'; ui.ok = true; render();
  };
  // The home-screen app can't open links, so a setup link can also be pasted here.
  const linkIn = h('input', { type: 'text', placeholder: 'Paste setup link', 'aria-label': 'Setup link', autocomplete: 'off', spellcheck: false });
  const linkErr = h('p', { class: 'warn small' });
  const useLink = () => {
    try { ui.pendingSetup = parseSetup(linkIn.value); ui.setupOpen = false; render(); }
    catch { linkErr.textContent = 'That isn\'t a complete setup link. Copy the whole link and try again.'; }
  };
  return h('div', {}, h('div', { class: 'card' }, h('h3', {}, 'Have a setup link?'),
    h('p', { class: 'small muted' }, 'Paste it here. This is the way to set up the home-screen app, which can\'t open links.'),
    h('label', { class: 'field col' }, linkIn), linkErr, h('div', { class: 'row' }, h('button', { class: 'btn primary', onclick: useLink }, 'Use setup link'))),
    h('div', { class: 'card' }, h('h3', {}, 'Google setup (first device only)'),
    h('p', { class: 'small muted' }, 'Paste the three values from Google Cloud. They are saved only on this device.'),
    h('label', { class: 'field col' }, h('span', {}, 'OAuth client ID'), f.clientId),
    h('label', { class: 'field col' }, h('span', {}, 'API key'), f.apiKey),
    h('label', { class: 'field col' }, h('span', {}, 'Project number'), f.project),
    err, h('div', { class: 'row' }, h('button', { class: 'btn', onclick: save }, 'Save'))));
}

function render() {
  const ready = cfg.clientId && cfg.apiKey && cfg.project;
  const main = document.getElementById('main');
  main.replaceChildren(...[
    h('p', {}, h('a', { href: './', class: 'link' }, '← Back to the app')),
    h('h2', {}, '☁️ Sync with Google Sheet'),
    h('p', { class: 'small muted' }, 'Shares your cards, used perks and saved offers between your devices through one Google Sheet in your Drive. Saved stores stay on each device. The app can open only Sheets it made or that you pick for it.'),
    ui.pendingOffers ? h('div', { class: 'card' }, h('h3', {}, `Save ${ui.pendingOffers.length} offers from the extension?`),
      h('p', { class: 'small' }, Object.entries(ui.pendingOffers.reduce((a, o) => ((a[o.bank] = (a[o.bank] || 0) + 1), a), {})).map(([b, n]) => `${BANKS[b]}: ${n}`).join(' · ')),
      h('p', { class: 'small muted' }, 'They replace this computer\'s saved offers for those banks, then sync to your Sheet.'),
      !(cfg.clientId && cfg.apiKey && cfg.project) ? h('p', { class: 'small warn' }, 'Sync isn\'t set up on this browser yet: the offers will be saved here only.') : null,
      h('div', { class: 'row' }, h('button', { class: 'btn primary', disabled: busy, onclick: () => {
        if (cfg.clientId && cfg.apiKey && cfg.project) applyOffers();
        else { const s = store.load(); s.offers = mergeOffers(s.offers, ui.pendingOffers); store.save(s); ui.pendingOffers = null; ui.msg = '✓ Saved on this browser.'; ui.ok = true; render(); }
      } }, 'Save and sync'), h('button', { class: 'btn', onclick: () => { ui.pendingOffers = null; render(); } }, 'Cancel'))) : null,
    ui.pendingSetup ? h('div', { class: 'card' }, h('h3', {}, 'Use this setup link?'),
      h('p', { class: 'small' }, `It connects this device to the Sheet ending in …${ui.pendingSetup.sheetId.slice(-6)}.`),
      h('p', { class: 'small warn' }, cfg.sheetId && cfg.sheetId !== ui.pendingSetup.sheetId ? 'This replaces the Sheet this device syncs with now. ' : '', 'Only use a link you or your wife sent. A link from anyone else could send your data to their Sheet.'),
      h('div', { class: 'row' }, h('button', { class: 'btn primary', onclick: applySetup }, 'Use it'), h('button', { class: 'btn', onclick: () => { ui.pendingSetup = null; render(); } }, 'Cancel'))) : null,
    ui.confirm ? h('div', { class: 'card' }, h('h3', {}, `Sync with "${ui.confirm.title}"?`),
      h('p', { class: 'small' }, `It has ${ui.confirm.cards} cards and ${ui.confirm.offers} offers.`,
        ui.confirm.hasLocal ? ' This first sync uses the Sheet\'s cards and perks instead of the ones on this device. Offers from banks only on this device are kept.' : ''),
      h('p', { class: 'small warn' }, 'Continue only if that is your Card Rewards Sheet.'),
      h('div', { class: 'row' }, h('button', { class: 'btn primary', onclick: () => { ui.confirmed = true; ui.confirm = null; sync(); } }, 'Yes, sync'),
        h('button', { class: 'btn', onclick: () => { ui.confirm = null; render(); } }, 'Cancel'))) : null,
    ready && !ui.confirm && !ui.pendingSetup && !ui.pendingOffers ? h('div', { class: 'card' },
      h('button', { class: 'btn primary', disabled: busy, onclick: sync }, cfg.sheetId ? 'Sign in and sync' : 'Sign in and create the Sheet'),
      ui.msg ? h('p', { class: ui.ok ? 'ok small' : 'warn small', role: 'status' }, ui.msg) : null,
      cfg.syncedAt ? h('p', { class: 'small muted' }, `Last synced on this device: ${cfg.syncedAt}`) : null,
      cfg.sheetId ? h('p', { class: 'small' }, h('a', { href: `https://docs.google.com/spreadsheets/d/${cfg.sheetId}/edit`, target: '_blank', rel: 'noopener noreferrer' }, 'Open the Sheet')) : null)
      : [ui.msg ? h('p', { class: ui.ok ? 'ok small' : 'warn small', role: 'status' }, ui.msg) : null, viewSetup()],
    ready && cfg.sheetId ? h('details', { class: 'card' }, h('summary', {}, 'Set up another device'),
      h('ol', { class: 'small' },
        h('li', {}, 'In Google Drive, share "Card Rewards sync" with the other person (Editor).'),
        h('li', {}, 'Copy this setup link and open it on the other device, in the browser you use for this app.'),
        h('li', {}, 'There, tap "Sign in and sync" and pick the Sheet once.')),
      h('p', { class: 'small warn' }, 'The link lets that device find your Sheet. It can\'t open it without a Google account the Sheet is shared with. Send it only to yourself or your wife.'),
      h('button', { class: 'btn', onclick: async e => {
        const link = setupLink();
        try { await navigator.clipboard.writeText(link); e.target.textContent = '✓ Copied'; }
        catch { e.target.replaceWith(h('textarea', { class: 'paste', readOnly: true, value: link })); }
      } }, 'Copy setup link')) : null,
    ready ? h('details', { class: 'card' }, h('summary', {}, 'Advanced'),
      h('button', { class: 'btn', onclick: () => { ui.setupOpen = true; render(); } }, 'Change Google setup'),
      ' ',
      h('button', { class: 'btn danger', onclick: () => { localStorage.removeItem(CFG_KEY); cfg = loadCfg(); token = null; ui.msg = 'Sync turned off on this device. Your data here is kept.'; render(); } }, 'Turn off sync on this device'),
      ui.setupOpen ? viewSetup() : null) : null,
  ].flat().filter(Boolean));
}

render();
if (cfg.clientId) loadScript('https://accounts.google.com/gsi/client').catch(() => {});
