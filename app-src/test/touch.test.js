import assert from 'node:assert/strict';
import { test } from 'node:test';
import { StrKey } from '@stellar/stellar-sdk';
import { TESTNET, createEscrow, sealHash } from '@ctp/core';
import { badCounter, touchError } from '../src/touch.js';
import { countsPage } from '../src/signer.js';
import { checkStep } from '../src/buyer-new.js';
import { shell } from '../src/shell.js';
import { judgePage, pile } from '../src/judge.js';
import { isCounter, isG } from '../src/util.js';

const C = StrKey.encodeContract(new Uint8Array(32).fill(7));
const G = TESTNET.readAccount;
const running = (hex) => ({ getContractInstance: async () => ({ executable: { type: 'contractExecutableWasm', wasmHash: { value: Buffer.from(hex, 'hex') } } }) });

test('a counter can be a wallet or a fingerprint account; other roles stay wallets', () => {
  assert.equal(isCounter(C), true);
  assert.equal(isCounter(G), true);
  assert.equal(isG(C), false);
  assert.equal(isCounter(`${C.slice(0, -1)}A`), false);
  const d = { supplier: G, receiver: C, approver: '', referee: G, agent: G };
  assert.ok(!/receiver/.test(checkStep(d, 2, G) ?? ''));
  assert.match(checkStep({ ...d, referee: C }, 2, 'x'), /referee/);
});

test('only real fingerprint accounts are accepted: a token or an escrow could never count', async () => {
  assert.equal(await badCounter(running(TESTNET.touchWasm), C), null);
  assert.match(await badCounter(running(TESTNET.wasmHash), C), /never count/);
  assert.match(await badCounter({ getContractInstance: async () => { throw new Error('404'); } }, C), /Couldn’t find/);
  assert.equal(await badCounter(null, G), null);
});

test('a fingerprint account cannot be used where a wallet is needed', async () => {
  const e = createEscrow({ sign: async () => assert.fail('must not sign'), server: {} });
  await assert.rejects(e.write('approve_invoice', [], C), /only counts/);
});

test('a dismissed touch says nothing was sent', () => {
  assert.match(touchError(Object.assign(new Error('The operation either timed out or was not allowed'), { name: 'NotAllowedError' })).message, /nothing was sent/);
  assert.equal(touchError(new Error('Error(Contract, #7)')).message, 'Error(Contract, #7)');
});

test('the seal commits to the fingerprint account itself', () => {
  const salt = 'ab'.repeat(32);
  assert.match(sealHash(1, 0, C, 10, salt), /^[0-9a-f]{64}$/);
  assert.notEqual(sealHash(1, 0, C, 10, salt), sealHash(1, 0, G, 10, salt));
});

test('the counting page: address to send, a touch to seal, and never the quantity', () => {
  const base = { orders: [], notes: {}, inputs: {}, lists: {}, busy: null, escrow: TESTNET.escrow, wallet: { address: C, touch: true } };
  assert.match(countsPage(base), /Send my address/);
  const o = { id: 3, title: 'Rice x47', accepted: true, paid: false, refunded: false, receiver: C, rep: G, expected_qty: 47, amount: '470000000', recounts: 0, commits: [], reveals: [] };
  const html = countsPage({ ...base, orders: [o] });
  assert.match(html, /Seal with fingerprint/);
  assert.doesNotMatch(html, /47/);
});

test('an invited counter sees only the count, not the console', () => {
  const html = shell({ flash: null }, { role: 'signer', page: 'touch' }, '<p>count</p>');
  assert.match(html, /count/);
  assert.doesNotMatch(html, /Buyer|Switch|Connect wallet/);
});

test('in the tour, the judge sees bags to count, never the number', () => {
  assert.equal(pile(9).match(/aria-label="bag"/g).length, 9);
  const tour = { running: true, touch: true, started: 1, steps: [], result: null, error: null, bags: 9, ask: { kind: 'count', busy: false, note: null } };
  const html = judgePage({ tour, inputs: {}, explorer: '' }).replace(/<svg[\s\S]*?<\/svg>/g, '');
  assert.match(html, /Seal with fingerprint/);
  assert.doesNotMatch(html, /\b9\b/);
});

test('a wrong count ends as a held order, told plainly', () => {
  const tour = { running: false, started: 1, steps: [], error: null, ask: null, result: { paid: false, counted: 8, there: 9, links: [], escrow: C } };
  assert.match(judgePage({ tour, inputs: {}, explorer: '' }), /You counted 8, the rep counted 9\. The money stayed put\./);
});

test('money that is held shows red, never a green tick', () => {
  const tour = { running: false, started: 1, error: null, ask: null, steps: [{ kind: 'held', ok: true, title: 'Held: 9.00 TUSD stays in the escrow', text: '' }], result: { paid: false, counted: 8, there: 9, links: [], escrow: C } };
  const html = judgePage({ tour, inputs: {}, explorer: '' });
  assert.match(html, /class="ts held"/);
  assert.match(html, /tour-done held/);
  assert.doesNotMatch(html, /✓/);
});
