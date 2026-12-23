import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PLAN, RICE, WHO, play } from '../scripts/demo-orders.js';
import { scValToNative } from '@stellar/stellar-sdk';
import { sealHash } from '../src/index.js';

/** An escrow in memory that can drop the connection after any number of writes. */
function fakeEscrow(orders, dieAfter = Infinity) {
  const calls = [];
  const w = (name, fn) => async (...a) => {
    if (calls.length >= dieAfter) throw new Error('fetch failed');
    calls.push(name);
    return { hash: `h${calls.length}`, value: fn(...a) };
  };
  const at = (id) => orders.find((o) => o.id === id);
  return {
    calls, escrow: 'E',
    orders: async () => structuredClone(orders),
    getOrder: async (id) => structuredClone(at(id)),
    createOrder: w('create', (p) => { orders.push({ ...p, id: orders.length + 1, accepted: false, refunded: false, recounts: 0, commits: [], reveals: [], invoice: null }); return orders.length; }),
    acceptOrder: w('accept', (_, id, { referee }) => { assert.equal(referee, WHO.referee); at(id).accepted = true; }),
    commitCount: w('seal', (signer, id, hash) => { const o = at(id); o.commits = [...o.commits.filter((c) => c.signer !== signer), { signer, hash }]; }),
    revealCount: w('unseal', (signer, id, qty, salt) => {
      const o = at(id);
      assert.equal(o.commits.length, 2, 'nobody unseals before both seals are in');
      assert.equal(o.commits.find((c) => c.signer === signer).hash, sealHash(id, 0, signer, qty, salt));
      o.reveals.push({ signer, qty });
    }),
    write: w('invoice', (_, args) => { at(Number(scValToNative(args[1]))).invoice = { invoice_hash: 'ab', amount: '1' }; }),
    approveInvoice: w('approve', (_, id) => { at(id).supplier_approval = {}; }),
    preview: async (id) => ({ verdict: at(id).supplier_approval ? 1 : 2, codes: [] }),
    executePayment: w('pay', (_, id) => { at(id).paid = true; }),
  };
}
const kit = () => ({ by: 1, seals: {}, saveSeal() {}, saveInvoice() {}, say() {} });

test('each demo order stops where it should', async () => {
  const orders = [];
  const e = fakeEscrow(orders);
  for (const p of PLAN) await play(e, p, kit());
  assert.deepEqual(e.calls, ['create', 'accept', 'seal', 'seal', 'unseal', 'unseal', 'invoice', 'create', 'accept']);
  assert.deepEqual(orders.map((o) => o.amount), ['80000000', '50000000']);
  assert.notEqual(WHO.receiver, WHO.rep);
});

test('a run cut off at any step carries on, with no second order and nothing done twice', async () => {
  for (let cut = 1; cut < 7; cut++) {
    const orders = [];
    const k = kit();
    await assert.rejects(play(fakeEscrow(orders, cut), PLAN[0], k));
    const rest = fakeEscrow(orders);
    await play(rest, PLAN[0], k);
    assert.equal(orders.length, 1);
    assert.equal(orders[0].reveals.length, 2);
    assert.equal(cut + rest.calls.length, 7, `cut after ${cut}`);
    const third = fakeEscrow(orders);
    await play(third, PLAN[0], k);
    assert.equal(third.calls.length, 0);
  }
});

test('the rice order waits for a person at both touches, then goes all the way to paid', async () => {
  const orders = [];
  const e = fakeEscrow(orders);
  const phone = 'CPHONE';
  const k = { ...kit(), phone };
  await play(e, RICE, k); // no one at the phone yet: it stops, and other orders can go first
  assert.deepEqual(e.calls, ['create', 'accept', 'seal']);
  const steps = [];
  const wait = async (o, step) => {
    steps.push(step);
    const real = orders.find((x) => x.id === o.id);
    if (step === 'seal') real.commits.push({ signer: phone, hash: 'x' });
    else real.reveals.push({ signer: phone, qty: 10 });
  };
  await play(e, RICE, { ...k, wait });
  assert.deepEqual(steps, ['seal', 'unseal']);
  assert.deepEqual(e.calls, ['create', 'accept', 'seal', 'unseal', 'invoice', 'approve', 'pay']);
  assert.equal(orders.length, 1);
  await play(e, RICE, { ...k, wait });
  assert.equal(e.calls.length, 7, 'nothing twice');
});

test('a phone that counts a different number stops the script before any invoice', async () => {
  const orders = [];
  const e = fakeEscrow(orders);
  const wait = async (o, step) => {
    const real = orders.find((x) => x.id === o.id);
    if (step === 'seal') real.commits.push({ signer: 'CPHONE', hash: 'x' });
    else real.reveals.push({ signer: 'CPHONE', qty: 9 });
  };
  await assert.rejects(play(e, RICE, { ...kit(), phone: 'CPHONE', wait }), /counts disagree/);
  assert.ok(!e.calls.includes('invoice'));
});
