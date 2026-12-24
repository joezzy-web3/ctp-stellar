import test from 'node:test';
import assert from 'node:assert/strict';
import { loadingPage, waitsFor } from '../src/skeleton.js';
import { countsPage } from '../src/signer.js';
import { isSample, rowStatus } from '../src/util.js';

const st = (x = {}) => ({ orders: [], updatedAt: null, loading: true, error: null, escrow: 'C1', demoEscrow: 'C1', wallet: { address: null, onTestnet: true }, notes: {}, inputs: {}, lists: {}, ...x });

test('before Stellar answers, no page claims there is nothing', () => {
  const claims = /\b0(\.00)?\b (USDC|open|paid)|No orders|Nothing|not listed/i;
  for (const [role, page] of [['buyer', ''], ['buyer', 'orders'], ['agent', ''], ['supplier', ''], ['supplier', 'accept'], ['supplier', 'invoices'], ['signer', ''], ['referee', ''], ['referee', 'disputes']]) {
    const html = loadingPage(st(), ...waitsFor({ role, page }));
    assert.doesNotMatch(html, claims, `${role}/${page}`);
    assert.match(html, /role="status"/);
  }
  assert.doesNotMatch(countsPage(st(), { bare: true }), /No accepted orders/);
});

test('a failed first read says so, instead of loading forever or showing an empty escrow', () => {
  assert.match(loadingPage(st({ error: 'x' }), 'Orders', 'orders'), /Can’t reach Stellar right now/);
});

test('forms and local pages never wait for the chain', () => {
  for (const r of [{ role: 'buyer', page: 'new' }, { role: 'judge', page: '' }, { role: 'supplier', page: 'transfers' }]) assert.equal(waitsFor(r), null);
});

test('a badge is only for your move or a problem', () => {
  assert.match(rowStatus('Paid', 'ok'), /st quiet/);
  assert.match(rowStatus('Waiting for the blind counts', 'hold'), /st quiet/);
  assert.match(rowStatus('To count', 'you'), /st you/);
  assert.match(rowStatus('Counts don’t match', 'bad'), /st bad/);
});

test('a connected wallet is not told the orders aren’t its own before we know', () => {
  assert.equal(isSample(st({ wallet: { address: 'GA' } })), false);
  assert.equal(isSample(st()), true);
});

test('a supplier with an invoice to approve is never told nothing is waiting', async () => {
  const { roleDashboard } = await import('../src/roledash.js');
  const o = { id: 1, title: 'Rice', amount: '10', supplier: 'GS', accepted: true, invoice: { invoice_hash: 'a', amount: '10' }, supplier_approval: null, commits: [], reveals: [], invoice_by: 1 };
  const html = roleDashboard(st({ orders: [o], updatedAt: 1, wallet: { address: 'GS', onTestnet: true } }), 'supplier');
  assert.match(html, /<b>1<\/b><span class="k2">waiting for your approval/);
});
