import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Account, Keypair, nativeToScVal } from '@stellar/stellar-sdk';
import { checksFor, contractError, createEscrow, normalizeOrder, parseInvoice, sealHash, slot, statusOf, TESTNET, unitsToUsdc, usdcToUnits } from '../src/index.js';

test('seal matches the contract (vector from the Rust test of commit_hash)', () => {
  const h = sealHash(1, 0, 'GD4ZH3A774JP4BF35GA5PLJEW5JCSLSNQ3O5M7SWFA77REQ7MT3M3DAS', 10, '07'.repeat(32));
  assert.equal(h, 'f0b7e1e7779a60d63220791d625ee38d435e2a3a3fd264b18f12670f42bc102e');
  assert.throws(() => sealHash(1, 0, 'GD4ZH3A774JP4BF35GA5PLJEW5JCSLSNQ3O5M7SWFA77REQ7MT3M3DAS', 10, 'xx'));
});

test('five checks follow the hold codes; a paid order passes all', () => {
  const o = { paid: false, refunded: false, accepted: true, invoice: { amount: '1' }, counts_revealed: 2 };
  const c = checksFor(o, { verdict: 2, codes: [5] });
  assert.deepEqual(c.map((x) => x.ok), [true, true, false, true, true]);
  assert.equal(statusOf(o, { verdict: 2, codes: [5] }), 'Held');
  assert.equal(statusOf(o, { verdict: 1, codes: [] }), 'Ready to pay');
  assert.ok(checksFor({ paid: true }, null).every((x) => x.ok));
  assert.deepEqual(checksFor(o, { verdict: 2, codes: [2, 6] }).map((x) => x.ok), [true, false, true, true, false]);
});

test('invoices and amounts', () => {
  assert.equal(usdcToUnits('10.00'), '100000000');
  assert.equal(unitsToUsdc('100000000'), '10.00');
  assert.equal(parseInvoice('INV-0002\nPO #2\n10 units\nTotal 10.00 USDC\n').amount_units, '100000000');
});

test('errors and orders decode', () => {
  assert.equal(contractError(new Error('Error(Contract, #18)')).name, 'InvoiceExists');
  assert.equal(slot(['None']), null);
  const o = normalizeOrder(2n, { supplier: 'GS', receiver: 'GR', agent: 'GA', referee: 'GF', expected_qty: 10n, amount: 100000000n, invoice_by: 1n, accepted: true, paid: false, refunded: false, reveals: [{ signer: 'GR', role: 1, qty: 10n }], invoice: ['None'], supplier_approval: ['None'] });
  assert.deepEqual(o.reveals, [{ signer: 'GR', role: 1, qty: 10 }]);
});

test('reads simulate, writes need a signer, attacks can be simulated without sending', async () => {
  let sent = false;
  const server = {
    getAccount: async (a) => new Account(a, '1'),
    simulateTransaction: async (tx) => {
      const name = JSON.stringify(tx.operations[0].func, (k, v) => (typeof v === 'bigint' ? String(v) : v));
      if (name.includes('submit_invoice')) return { error: 'HostError: Error(Contract, #18)', events: [], _parsed: true };
      return { result: { retval: nativeToScVal(true) }, events: [], _parsed: true };
    },
    sendTransaction: async () => { sent = true; },
  };
  const esc = createEscrow({ server, source: Keypair.random().publicKey() });
  assert.equal(esc.escrow, TESTNET.escrow);
  assert.equal(await esc.isAgent(TESTNET.readAccount), true);
  const r = await esc.simulate('submit_invoice', [], TESTNET.readAccount);
  assert.equal(r.ok, false);
  assert.match(r.error, /#18/);
  await assert.rejects(esc.write('submit_invoice', [], TESTNET.readAccount), /read-only/);
  assert.equal(sent, false);
});
