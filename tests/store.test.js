import test from 'node:test';
import assert from 'node:assert/strict';
import { sanitize } from '../js/store.js';

test('sanitize drops hostile or malformed data from the Sheet', () => {
  const evil = JSON.parse(`{"settings":{"mine":["prime_visa",5,{"x":1},"nope","prime_visa"],"cpp":{"ur":1.5,"bad":"<img>","__proto__":{"polluted":1}},
    "rates":{"c":{"0":3,"1":"x","2":99}},"anniversary":{"c":13,"d":4},"choice":{"c":"dining","d":{}},
    "rotating":{"c":{"q":"2026Q4","cats":["gas",7]},"d":"x"},
    "custom":[{"id":"custom_1","custom":true,"name":"X","base":1,"rules":[],"src":"https://evil"},{"id":"custom_2","custom":true,"name":"Y","base":1.5,"rules":[{"cat":"gas","rate":3}]}]},
    "perks":{"p1":{"key":"2026-12","extra":"x"},"p2":{"date":"2026-01-01"},"p3":{"date":"soon"},"p4":"str"},
    "offers":[{"bank":"citi","merchant":"Uber","value":"$10","expires":"2026-12-31","added":true,"evil":1}]}`);
  const s = sanitize(evil);
  assert.deepEqual(s.settings.mine, ["prime_visa"]);
  assert.deepEqual(s.settings.cpp, { ur: 1.5 });
  assert.equal({}.polluted, undefined);
  assert.deepEqual(s.settings.rates, { c: { 0: 3 } });
  assert.deepEqual(s.settings.anniversary, { d: 4 });
  assert.deepEqual(s.settings.choice, { c: 'dining' });
  assert.deepEqual(s.settings.rotating, { c: { q: '2026Q4', cats: ['gas'] } });
  assert.deepEqual(s.settings.custom.map(c => c.id), ['custom_2']);
  assert.deepEqual(s.perks, { p1: { key: '2026-12' }, p2: { date: '2026-01-01' }, p3: {}, p4: {} });
  assert.deepEqual(Object.keys(s.offers[0]).sort(), ['added', 'bank', 'expires', 'merchant', 'value']);
  assert.deepEqual(sanitize(null).settings.mine, []);
});

test('sanitize keeps only well-formed recent stores, tour flag and what-if', () => {
  const s = sanitize({ recent: [{ name: 'Costco', cat: 'grocery' }, { name: 'X', cat: 'nope' }, { name: '', cat: 'gas' }, 'str', { name: 'a'.repeat(61), cat: 'gas' }],
    tourSeen: 'yes', whatif: { pick: { x: 1 }, rate: 99, fee: 10, spend: { gas: 100, bad: 'x', __proto__: { p: 1 } }, extra: 1 } });
  assert.deepEqual(s.recent, [{ name: 'Costco', cat: 'grocery' }]);
  assert.equal(s.tourSeen, false);
  assert.deepEqual(s.whatif, { pick: 'flat', rate: 3, fee: 10, spend: { gas: 100 } });
  assert.equal(sanitize({ tourSeen: true }).tourSeen, true);
});
