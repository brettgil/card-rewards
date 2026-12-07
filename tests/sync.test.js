import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeState, snapshot, toRows, fromRows } from '../js/syncmerge.js';

const S = (mine, perks = {}, offers = []) => ({ settings: { mine, custom: [], cpp: {}, rates: {}, anniversary: {}, choice: {}, rotating: {} }, perks, offers });
const off = (bank, merchant, added = false) => ({ bank, merchant, value: '5%', expires: null, added });

test('first device: empty Sheet takes this device', () => {
  const local = S(['a'], { p1: { key: '2026-12' } }, [off('citi', 'Uber')]);
  const { result } = mergeState(local, {}, {});
  assert.deepEqual(result, { settings: local.settings, perks: local.perks, offers: local.offers });
});

test('new device: Sheet wins over empty local', () => {
  const remote = S(['a', 'b'], { p1: { key: '2026-12' } }, [off('chase', 'Shell')]);
  const { result, conflicts } = mergeState(S([]), remote, {});
  assert.deepEqual(result.settings.mine, ['a', 'b']);
  assert.equal(result.offers.length, 1);
  assert.deepEqual(conflicts, []);
});

test('only one side changed: that side wins, per part', () => {
  const base = S(['a'], { p1: { key: 'x' } }, [off('citi', 'Uber')]);
  const last = snapshot(base);
  const local = S(['a'], { p1: {} }, [off('citi', 'Uber')]); // unticked perk here
  const remote = S(['a', 'b'], { p1: { key: 'x' } }, [off('citi', 'Uber', true), off('chase', 'Shell')]); // other device added card + offers
  const { result, conflicts } = mergeState(local, remote, last);
  assert.deepEqual(result.settings.mine, ['a', 'b']);
  assert.deepEqual(result.perks, {});
  assert.equal(result.offers.find(o => o.bank === 'citi').added, true);
  assert.ok(result.offers.some(o => o.bank === 'chase'));
  assert.deepEqual(conflicts, []);
});

test('both changed: this device kept and reported', () => {
  const last = snapshot(S(['a']));
  const { result, conflicts } = mergeState(S(['a', 'x']), S(['a', 'y']), last);
  assert.deepEqual(result.settings.mine, ['a', 'x']);
  assert.deepEqual(conflicts, ['cards']);
});

test('a bank cleared on one side stays cleared', () => {
  const base = S(['a'], {}, [off('citi', 'Uber')]);
  const last = snapshot(base);
  const { result } = mergeState(S(['a'], {}, []), base, last);
  assert.equal(result.offers.length, 0);
});

test('rows round-trip, including big data split across cells', () => {
  const many = Array.from({ length: 1500 }, (_, i) => off('citi', `Merchant number ${i} with a long name`));
  const s = S(['a'], { p: { key: 'k' } }, many);
  const rows = toRows(s);
  assert.ok(rows.every(r => r[2].length <= 40000));
  assert.ok(rows.length > 4);
  assert.deepEqual(fromRows(rows), s);
  assert.equal(fromRows([]), null);
  assert.deepEqual(fromRows([['h'], ['settings', '0', '{bad json']]), {});
});

test('perk unticked elsewhere stays unticked', () => {
  const base = S(['a'], { p1: { key: 'x' } });
  const last = snapshot(base);
  const { result } = mergeState(base, S(['a'], {}), last);
  assert.deepEqual(result.perks, {});
});

test('damaged offers part never wipes offers', () => {
  const base = S(['a'], {}, [off('citi', 'Uber')]);
  const { result } = mergeState(base, { settings: base.settings, perks: {} }, snapshot(base));
  assert.equal(result.offers.length, 1);
});

test('leftover rows from a longer earlier write are ignored', () => {
  const big = toRows(S(['a'], {}, Array.from({ length: 1500 }, (_, i) => off('citi', `Merchant number ${i} with a long name`))));
  const small = toRows(S(['b'], {}, [off('citi', 'Uber')]));
  const mixed = [...small, ...big.slice(small.length)];
  assert.deepEqual(fromRows(mixed).offers.length, 1);
});

test('first sync never replaces a wallet with an empty one from the Sheet', () => {
  const { result } = mergeState(S(['a', 'b']), S([]), {});
  assert.deepEqual(result.settings.mine, ['a', 'b']);
});
