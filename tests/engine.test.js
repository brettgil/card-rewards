import test from 'node:test';
import assert from 'node:assert/strict';
import { rank, whatIf, myCards, quarterKey } from '../js/engine.js';
import { CARDS, MERCHANTS, CATEGORIES } from '../js/data.js';

const SIX = ['wf_active_cash', 'venture_x', 'amex_gold', 'sapphire_pref', 'prime_visa', 'united_explorer'];
const S = (extra = {}) => ({ mine: SIX, ...extra });
const best = (cat, opts = {}, s = S()) => rank(cat, opts, s).ranked[0]?.card.id;
const m = n => MERCHANTS.find(x => x.name === n);

test('catalog is well formed', () => {
  const ids = new Set();
  const cats = new Set([...CATEGORIES.map(c => c.id), 'rotating']);
  for (const c of CARDS) {
    assert.ok(!ids.has(c.id), `dup ${c.id}`); ids.add(c.id);
    for (const r of c.rules) assert.ok(cats.has(r.cat), `${c.id} bad cat ${r.cat}`);
    assert.ok(c.src.startsWith('https://'), c.id);
  }
  assert.ok(CARDS.length >= 20);
});

test('no cards picked -> nothing ranked', () => {
  assert.equal(rank('gas', {}, {}).ranked.length, 0);
});

test('sample wallet winners', () => {
  assert.equal(best('gas'), 'sapphire_pref');
  assert.equal(best('dining'), 'amex_gold');
  assert.equal(best('grocery'), 'amex_gold');
  assert.equal(best('amazon'), 'prime_visa');
  assert.equal(best('other'), 'wf_active_cash');      // ties 2X@1c, no fee wins
  assert.equal(best('car_rental'), 'united_explorer'); // primary coverage preferred
  assert.equal(best('other', { abroad: true }), 'venture_x');
  assert.equal(best('gas', {}, { mine: ['pnc', 'prime_visa'] }), 'pnc');
  assert.equal(best('dining', {}, { mine: ['pnc', 'freedom_unl'] }), 'freedom_unl'); // tie, uncapped wins
});

test('Costco: visa only; Costco card bonus by merchant', () => {
  const r = rank('other', { merchant: m('Costco') }, S());
  assert.ok(!r.ranked.some(x => x.card.network === 'amex'));
  assert.equal(best('other', { merchant: m('Costco') }, { mine: ['costco_visa', 'citi_dc'] }), 'costco_visa');
  assert.equal(rank('gas', { merchant: m('Costco Gas') }, { mine: ['costco_visa'] }).ranked[0].rate, 5);
});

test('parent categories: travel bonus covers hotels', () => {
  assert.equal(rank('hotel', {}, { mine: ['wf_autograph'] }).ranked[0].rate, 3);
});

test('choice category only when chosen', () => {
  assert.equal(rank('gas', {}, { mine: ['boa_custom'] }).ranked[0].rate, 1);
  assert.equal(rank('gas', {}, { mine: ['boa_custom'], choice: { boa_custom: 'gas' } }).ranked[0].rate, 3);
});

test('rotating only for this quarter', () => {
  const s = { mine: ['discover_it'], rotating: { discover_it: { q: quarterKey(), cats: ['grocery'] } } };
  assert.equal(rank('grocery', {}, s).ranked[0].rate, 5);
  assert.equal(rank('wholefoods', {}, s).ranked[0].rate, 5); // child of grocery
  s.rotating.discover_it.q = '2000Q1';
  assert.equal(rank('grocery', {}, s).ranked[0].rate, 1);
});

test('Apple Card merchant bonus', () => {
  assert.equal(rank('gas', { merchant: m('Exxon') }, { mine: ['apple_card'] }).ranked[0].rate, 3);
  assert.equal(rank('gas', { merchant: m('Shell') }, { mine: ['apple_card'] }).ranked[0].rate, 2);
});

test('custom card', () => {
  const custom = [{ id: 'custom_x', custom: true, name: 'X', network: 'visa', currency: 'cash', cpp: 1, annualFee: 0, foreignFee: false, base: 1, rules: [{ cat: 'gas', rate: 6, note: '' }], notes: [], perks: [] }];
  assert.equal(best('gas', {}, S({ custom })), 'custom_x');
  assert.equal(myCards(S({ custom })).length, SIX.length + 1);
});

test('what-if flat 3%', () => {
  const card = { id: 'f', currency: 'cash', base: 3, annualFee: 50, rules: [] };
  const r = whatIf(card, { other: 1000, gas: 200 }, S());
  assert.equal(Math.round(r.gain), 120);
  assert.equal(Math.round(r.net), 70);
});
