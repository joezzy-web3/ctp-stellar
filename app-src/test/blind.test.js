import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };
const { autoTitle } = await import('../src/buyer-new.js');
const { countsPage } = await import('../src/signer.js');
const { roleDashboard } = await import('../src/roledash.js');
const { blindTitle } = await import('../src/util.js');

test('a title made from the lines names the items, never how many', () => {
  assert.equal(autoTitle({ lines: [{ item: 'Rice, 50 kg bag', qty: '10' }, { item: 'Beans', qty: '4' }] }), 'Rice, 50 kg bag, Beans');
});

test('quantities are cut from older titles, and sizes are left alone', () => {
  assert.equal(blindTitle('Rice, 50 kg bag x10, Beans x4'), 'Rice, 50 kg bag, Beans');
  assert.equal(blindTitle('Timber 2x4, 3 m'), 'Timber 2x4, 3 m');
});

test('no counter page shows the ordered quantity or the total', () => {
  const order = (id) => ({ id, title: 'Rice, 50 kg bag x777', expected_qty: 777, amount: '7770000000', accepted: true, paid: false, refunded: false, supplier: 'GS', receiver: 'GR', rep: 'GP', approver: null, recounts: 0, commits: [], reveals: [], invoice: null, supplier_approval: null, checks: [], invoice_by: id });
  for (const address of ['GR', 'GP', null])
    for (const n of [1, 5]) {
      const state = { orders: Array.from({ length: n }, (_, i) => order(i + 1)), wallet: { address }, inputs: {}, notes: {}, lists: {}, escrow: 'C', busy: null };
      for (const html of [countsPage(state), roleDashboard(state, 'signer')]) {
        assert.match(html, /Rice, 50 kg bag/);
        assert.doesNotMatch(html, /777/);
      }
    }
});
