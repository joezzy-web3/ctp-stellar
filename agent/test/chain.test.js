import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Account, Keypair, nativeToScVal, xdr } from '@stellar/stellar-sdk';
import { createChain, normalizeOrder, slot } from '../src/chain.js';

test('slots and orders decode to plain values', () => {
  assert.equal(slot(['None']), null);
  assert.deepEqual(slot(['Some', { a: 1 }]), { a: 1 });
  const o = normalizeOrder(1n, {
    supplier: 'GS', receiver: 'GR', agent: 'GA', referee: 'GF', expected_qty: 10n, amount: 100000000n,
    invoice_by: 5n, accepted: true, paid: false, refunded: false, reveals: [{}, {}],
    invoice: ['Some', { submitted_by: 'GA', invoice_hash: Buffer.alloc(32, 1), amount: 100000000n }],
    supplier_approval: ['None'],
  });
  assert.equal(o.invoice.invoice_hash, '01'.repeat(32));
  assert.equal(o.amount, '100000000');
  assert.equal(o.supplier_approval, null);
  assert.equal(o.counts_revealed, 2);
});

test('without a secret the client reads and refuses to sign', async () => {
  const kp = Keypair.random();
  const server = {
    getAccount: async (a) => new Account(a, '1'),
    simulateTransaction: async (tx) => {
      const op = tx.operations[0];
      assert.match(JSON.stringify(op.func, (k, v) => (typeof v === 'bigint' ? String(v) : v)), /"is_agent"/);
      return { result: { retval: nativeToScVal(true) }, transactionData: '', minResourceFee: '0', events: [], _parsed: true };
    },
  };
  const chain = createChain({
    passphrase: 'Test SDF Network ; September 2015',
    escrow: 'CDOBS3GS243EKBNTCL5WCQVKPANNDDBRUCO36GYONDO5WCWRST6OF7LX',
    agentAddress: kp.publicKey(), agentSecret: null, server, rpcUrl: 'https://x',
  });
  assert.equal(chain.canSign, false);
  assert.equal(await chain.isAgent(), true);
  await assert.rejects(chain.submitInvoice(1, 'ab'.repeat(32), '1'), /read-only/);
  await assert.rejects(chain.submitInvoice(1, 'not-hex', '1'), /64 hex/);
});

test('a contract refusal in simulation is thrown before anything is sent', async () => {
  const kp = Keypair.random();
  let sent = false;
  const server = {
    getAccount: async (a) => new Account(a, '1'),
    simulateTransaction: async () => ({ error: 'HostError: Error(Contract, #18)', events: [], _parsed: true }),
    sendTransaction: async () => { sent = true; },
  };
  const chain = createChain({
    passphrase: 'Test SDF Network ; September 2015',
    escrow: 'CDOBS3GS243EKBNTCL5WCQVKPANNDDBRUCO36GYONDO5WCWRST6OF7LX',
    agentSecret: kp.secret(), server, rpcUrl: 'https://x',
  });
  assert.equal(chain.me, kp.publicKey());
  await assert.rejects(chain.submitInvoice(1, 'ab'.repeat(32), '100'), /#18/);
  assert.equal(sent, false);
});
