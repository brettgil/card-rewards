import test from 'node:test';
import assert from 'node:assert/strict';
import { parseOffers, mergeOffers, offersFor, expiringSoon, cleanOffer } from '../js/offers.js';

const sample = JSON.stringify([
  { bank: 'citi', merchant: 'Uber', value: '$10 Back', expires: '2026-12-31', added: false },
  { bank: 'citi', merchant: 'Uber', value: '$10 Back', expires: '2026-12-31', added: false },
  { bank: 'citi', merchant: 'Old Shop', value: '5%', expires: '2026-01-01', added: true },
  { bank: 'chase', merchant: 'Shell', value: '3% back', expires: null, added: true },
  { bank: 'evil', merchant: 'X', value: '1', expires: null },
  { bank: 'citi', merchant: '<img src=x onerror=alert(1)>', value: 5, expires: 'soon', __proto__: { added: true } },
  'junk', null, [],
]);

test('parse keeps only valid, whitelisted, deduped offers', () => {
  const { offers, error } = parseOffers(sample);
  assert.equal(error, null);
  assert.equal(offers.length, 4);
  for (const o of offers) assert.deepEqual(Object.keys(o).sort(), ['added', 'bank', 'expires', 'merchant', 'value']);
  const weird = offers.find(o => o.merchant.startsWith('<img'));
  assert.equal(weird.value, ''); assert.equal(weird.expires, null); assert.equal(weird.added, false);
});

test('parse rejects non-JSON, objects, huge input', () => {
  assert.ok(parseOffers('hello').error);
  assert.ok(parseOffers('{"a":1}').error);
  assert.ok(parseOffers('').error);
  assert.ok(parseOffers('[' + ' '.repeat(1_000_001) + ']').error);
  assert.equal(cleanOffer({ bank: 'toString', merchant: 'a' }), null);
});

test('merge replaces only the banks in the new paste', () => {
  const saved = [{ bank: 'citi', merchant: 'A', value: '', expires: null, added: false }, { bank: 'chase', merchant: 'B', value: '', expires: null, added: false }];
  const out = mergeOffers(saved, [{ bank: 'citi', merchant: 'C', value: '', expires: null, added: false }]);
  assert.deepEqual(out.map(o => o.merchant).sort(), ['B', 'C']);
});

test('store matching and expiry', () => {
  const { offers } = parseOffers(sample);
  const today = '2026-12-07';
  assert.equal(offersFor('Uber Eats', offers, today).length, 1);
  assert.equal(offersFor('shell', offers, today).length, 1);
  assert.equal(offersFor('Old Shop', offers, today).length, 0, 'expired hidden');
  assert.equal(offersFor('ub', offers, today).length, 0, 'too short');
  assert.deepEqual(expiringSoon(offers, 30, today).map(o => o.merchant), ['Uber']);
});
