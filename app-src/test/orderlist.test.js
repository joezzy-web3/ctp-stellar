import test from 'node:test';
import assert from 'node:assert/strict';
import { accordion, matches, pageOf, sortOrders } from '../src/orderlist.js';

const o = (id, x = {}) => ({ id, title: `Item ${id}`, amount: '10000000', invoice_by: 100 - id, paid: false, refunded: false, status: 'Held', ...x });
const st = () => ({ lists: {}, inputs: {}, focusOrder: null });

test('open orders come first: yours, ready, then the soonest date; closed ones newest first', () => {
  const list = [o(1, { paid: true }), o(2), o(3), o(4, { status: 'Ready to pay' }), o(5, { paid: true }), o(6, { invoice_by: 999 })];
  assert.deepEqual(sortOrders(list, (x) => x.id === 6).map((x) => x.id), [6, 4, 3, 2, 5, 1]);
});

test('search takes a number or words from the title', () => {
  assert.ok(matches(o(12), '#12') && matches(o(12), '12') && matches(o(12), 'item'));
  assert.ok(!matches(o(12), '#1') && !matches(o(12), 'rice'));
});

test('eight to a page, and a focused order opens its own tab and page', () => {
  const s = st();
  const list = Array.from({ length: 30 }, (_, i) => o(i + 1, { paid: i < 20 }));
  assert.equal(pageOf(s, 'k', list).items.length, 8);
  const p = pageOf(s, 'k', list, { focus: 1 });
  assert.equal(s.lists.k.tab, 'paid');
  assert.ok(p.items.some((x) => x.id === 1));
});

test('a page past the end falls back to the last one, and titles are escaped', () => {
  const s = st();
  s.lists.k = { tab: 'open', page: 9 };
  assert.equal(pageOf(s, 'k', [o(1), o(2)]).items.length, 2);
  const html = accordion(s, 'a', [1, 2, 3, 4].map((i) => o(i, { title: '<img src=x>' })), { render: () => '', rowState: () => ({ text: '', kind: '' }) });
  assert.ok(!html.includes('<img'));
});

test('a long page opens one card; three or fewer stay open in full', () => {
  const opt = { render: (x) => `[full ${x.id}]`, rowState: () => ({ text: 'x', kind: 'ok' }) };
  assert.equal((accordion(st(), 'a', [o(1), o(2), o(3)], opt).match(/\[full/g)).length, 3);
  assert.equal((accordion(st(), 'a', [1, 2, 3, 4, 5].map((i) => o(i)), opt).match(/\[full/g)).length, 1);
});
