import test from 'node:test';
import assert from 'node:assert/strict';
import { TESTNET } from '@ctp/core';
import { withHistory } from '../src/history.js';

test('the demo’s activity survives the node dropping old events', () => {
  const all = withHistory(TESTNET.escrow, []);
  assert.equal(all.length, 23);
  assert.equal(all[0].words, 'Cleared and paid');
  for (const e of all) assert.match(e.tx, /^[0-9a-f]{64}$/);
});

test('an event the node still holds is never listed twice, and new ones come first', () => {
  const saved = withHistory(TESTNET.escrow, []);
  const live = [{ order_id: 2, words: 'Supplier approved the invoice', tx: 'ab'.repeat(32) }, saved[0]];
  const all = withHistory(TESTNET.escrow, live);
  assert.equal(all.length, 24);
  assert.equal(all[0], live[0]);
  assert.equal(all.filter((e) => e.tx === saved[0].tx).length, 1);
});

test('any other escrow shows only its own events', () => {
  assert.deepEqual(withHistory('C'.padEnd(56, 'A'), []), []);
});
