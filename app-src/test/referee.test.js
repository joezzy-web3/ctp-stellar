import test from 'node:test';
import assert from 'node:assert/strict';
import { TESTNET, disputeOf } from '@ctp/core';
import { disputesPage } from '../src/referee.js';
import { acceptPage } from '../src/supplier.js';

const DUE = 1000;
const c = (role) => ({ signer: `S${role}`, role, hash: 'x' });
const r = (role, qty) => ({ signer: `S${role}`, role, qty });
const o = (x = {}) => ({ id: 1, title: 'Rice', amount: '10000000', expected_qty: 10, supplier: 'GSUP', receiver: 'GREC', referee: 'GREF', invoice_by: DUE, accepted: true, paid: false, refunded: false, ruled_delivered: false, rep_sealed: true, commits: [], reveals: [], ...x });
const st = (order, address = 'GREF') => ({ orders: [order], wallet: { address, onTestnet: true, supplier: true }, notes: {}, inputs: {}, lists: {}, token: TESTNET.usdc });

test('a dispute is what the contract says it is', () => {
  const both = [c(1), c(3)];
  assert.equal(disputeOf(o({ rep_sealed: false }), DUE + 1), null, 'no rep count, no dispute');
  assert.equal(disputeOf(o({ commits: both, reveals: [r(1, 10), r(3, 10)] }), 1), null, 'the counts agree');
  assert.equal(disputeOf(o({ commits: both, reveals: [r(1, 10), r(3, 10), r(2, 9)] }), 1).ready, true, 'the approver disagrees');
  assert.equal(disputeOf(o({ commits: both, reveals: [r(1, 8), r(3, 10)] }), 1).ready, true, 'the counts differ');
  assert.equal(disputeOf(o({ commits: [c(3)] }), DUE).ready, false, 'the receiver still has time');
  assert.equal(disputeOf(o({ commits: [c(3)] }), DUE + 1).ready, true, 'the receiver never came');
  assert.equal(disputeOf(o({ commits: both, reveals: [r(1, 8), r(3, 10)], ruled_delivered: true }), 1), null, 'already ruled');
});

test('only the named referee gets live buttons, and only when it may rule', () => {
  const late = st(o({ commits: [c(3)] }));
  const live = (html) => (html.match(/data-act="rule"[^>]*>/g) ?? []).filter((b) => !b.includes('disabled')).length;
  assert.equal(live(disputesPage(late, DUE + 1)), 2);
  assert.equal(live(disputesPage(late, DUE)), 0);
  assert.equal(live(disputesPage({ ...late, wallet: { ...late.wallet, address: 'GELSE' } }, DUE + 1)), 0);
  assert.match(disputesPage(late, DUE + 1), /never counted/);
});

test('a supplier is not offered an order whose money is a made-up token', () => {
  const s = st(o({ accepted: false }), 'GSUP');
  const ready = (html) => !/data-act="accept"[^>]*disabled/.test(html);
  assert.ok(ready(acceptPage(s)));
  s.token = 'CFAKE';
  assert.ok(!ready(acceptPage(s)));
  assert.match(acceptPage(s), /isn’t Circle USDC/);
});
