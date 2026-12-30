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
  const approved = { ...o, invoice: { invoice_hash: 'aa', amount: '1' }, supplier_approval: { invoice_hash: 'aa', amount: '1' } };
  assert.deepEqual(checksFor(approved, { verdict: 2, codes: [2, 6] }).map((x) => x.ok), [true, false, true, true, false]);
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

test('NewOrder encodes as a sorted symbol map; no approver is void; a whole call serializes', async () => {
  const { arg } = await import('../src/index.js');
  const { Contract, TransactionBuilder, Account } = await import('@stellar/stellar-sdk');
  const a = 'GD4ZH3A774JP4BF35GA5PLJEW5JCSLSNQ3O5M7SWFA77REQ7MT3M3DAS';
  const base = { title: 'Rice, 50 kg bag x10', supplier: a, receiver: a, referee: a, agent: a, amount: '100000000', expected_qty: 10, invoice_by: 1800000000 };
  const j = JSON.parse(JSON.stringify(arg.newOrder({ ...base, approver: null })));
  assert.deepEqual(j.map.map((e) => e.key.symbol), ['agent', 'amount', 'approver', 'expected_qty', 'invoice_by', 'receiver', 'referee', 'supplier', 'title']);
  assert.equal(j.map[2].val, 'void');
  const k = JSON.parse(JSON.stringify(arg.newOrder({ ...base, approver: a })));
  assert.equal(k.map[2].val.address, a);
  const tx = new TransactionBuilder(new Account(a, '1'), { fee: '100', networkPassphrase: TESTNET.passphrase })
    .addOperation(new Contract(TESTNET.escrow).call('create_order', arg.newOrder({ ...base, approver: a })))
    .setTimeout(60)
    .build();
  const back = TransactionBuilder.fromXDR(tx.toXDR(), TESTNET.passphrase);
  assert.equal(back.toXDR(), tx.toXDR());
});

test('the four console writes build their calls before asking the wallet', async () => {
  const { Account, Keypair, rpc } = await import('@stellar/stellar-sdk');
  const kp = Keypair.random();
  const seen = [];
  const server = {
    getAccount: async (a) => new Account(a, '1'),
    simulateTransaction: async (tx) => {
      seen.push(JSON.stringify(tx.operations[0].func));
      return { error: 'Error(Contract, #21)' };
    },
  };
  const esc = createEscrow({ server, sign: async () => { throw new Error('must not sign a refused call'); } });
  const a = kp.publicKey();
  const h = 'ab'.repeat(32);
  for (const call of [
    () => esc.acceptOrder(a, 3, { invoiceBy: 1800000000, referee: a, rep: a }),
    () => esc.approveInvoice(a, 3, h, '100000000'),
    () => esc.commitCount(a, 3, h),
    () => esc.revealCount(a, 3, 10, h),
  ]) await assert.rejects(call, /#21/);
  assert.equal(seen.length, 4);
  assert.match(seen.join(), /accept_order/);
  assert.match(seen.join(), /reveal_count/);
  void rpc;
});

test('recent events: clamps to the node window, pages through empty slices, keeps the newest', async () => {
  const { recentEvents } = await import('../src/index.js');
  const ev = (n) => ({ topic: [], value: null, txHash: `t${n}`, ledgerClosedAt: '', ledger: n });
  const calls = [];
  // Page 1 and 2 scan empty slices; page 3 holds today's events; page 4 has nothing new.
  const pages = { c1: { events: [], cursor: 'c2' }, c2: { events: [ev(199_990), ev(199_991), ev(199_992)], cursor: 'c3' }, c3: { events: [], cursor: 'c3' } };
  const server = {
    getLatestLedger: async () => ({ sequence: 200_000 }),
    getHealth: async () => { throw new Error('no health'); },
    getEvents: async (q) => {
      calls.push(q);
      if (q.startLedger != null && q.startLedger < 180_000) throw new Error('startLedger must be between the oldest ledger: 180000 and the latest ledger: 200000');
      if (q.startLedger != null) return { events: [], cursor: 'c1' };
      return pages[q.cursor];
    },
  };
  const out = await recentEvents(server, TESTNET.escrow, { keep: 2 });
  assert.equal(calls[1].startLedger, 180_001);
  assert.deepEqual(out.events.map((e) => e.ledger), [199_992, 199_991]);
  assert.equal(out.next, 'c3');
  const again = await recentEvents(server, TESTNET.escrow, { from: out.next });
  assert.deepEqual(again.events, []);
});

test('titles: the byte limit matches the contract, counting UTF-8 bytes', async () => {
  const { MAX_TITLE_BYTES, titleBytes, contractError } = await import('../src/index.js');
  assert.equal(MAX_TITLE_BYTES, 64);
  assert.equal(titleBytes('Rice x10'), 8);
  assert.equal(titleBytes('Garri ₦'), 9);
  assert.match(contractError('Error(Contract, #43)').words, /title/);
});

test('checks: no invoice means approval and amount have not passed yet', async () => {
  const { checksFor } = await import('../src/index.js');
  const ok = (o, p) => Object.fromEntries(checksFor(o, p).map((c) => [c.key, c.ok]));
  const noInv = ok({ paid: false, invoice: null, supplier_approval: null }, { codes: [1] });
  assert.deepEqual(noInv, { invoice: false, count: true, approval: false, amount: false, hold: true });
  const inv = { invoice_hash: 'aa', amount: '5' };
  const approved = ok({ paid: false, invoice: inv, supplier_approval: { invoice_hash: 'aa', amount: '5' } }, { codes: [] });
  assert.equal(approved.approval, true);
  const other = ok({ paid: false, invoice: inv, supplier_approval: { invoice_hash: 'bb', amount: '5' } }, { codes: [5] });
  assert.equal(other.approval, false);
});

test('pre-clear answers from the contract preview, in plain words', async () => {
  const { preclear } = await import('../src/index.js');
  const order = { id: 4, title: 'Rice x10', amount: '100000000', accepted: true, paid: false, refunded: false, counts_revealed: 2, invoice: { invoice_hash: 'ab'.repeat(32), amount: '100000000' }, supplier_approval: null };
  const esc = { escrow: 'CX', config: async () => ({ token: TESTNET.usdc }), getOrder: async () => order, preview: async () => ({ verdict: 2, codes: [5], paid: false, refunded: false }) };
  const a = await preclear(esc, 4, { invoiceHash: 'AB'.repeat(32) });
  assert.equal(a.would_clear_now, false);
  assert.equal(a.invoice_matches, true);
  assert.equal(a.checks.find((c) => c.check === 'Supplier approval').ok, false);
  assert.match(a.summary, /^Held: /);
  const ready = await preclear({ ...esc, preview: async () => ({ verdict: 1, codes: [] }) }, 4);
  assert.equal(ready.would_clear_now, true);
  assert.equal(ready.escrowed_usdc, '10.00');
  assert.equal(ready.warning, undefined);
});

test('pre-clear never calls a made-up token USDC', async () => {
  const { preclear } = await import('../src/index.js');
  const order = { id: 1, title: 'Rice x10', amount: '100000000', accepted: true, paid: false, refunded: false, counts_revealed: 2, invoice: null, supplier_approval: null };
  const esc = { escrow: 'CX', config: async () => ({ token: 'CFAKE' }), getOrder: async () => order, preview: async () => ({ verdict: 1, codes: [] }) };
  const a = await preclear(esc, 1);
  assert.equal(a.escrowed_usdc, null);
  assert.equal(a.token, 'CFAKE');
  assert.match(a.warning, /not Circle USDC/);
  assert.match(a.summary, /not Circle USDC/);
});

test('buying a pre-clear: a price over the spending cap is refused before anything is signed', async () => {
  const { buyPreclear } = await import('../src/index.js');
  const { Keypair } = await import('@stellar/stellar-sdk');
  const required = {
    x402Version: 2,
    error: 'Payment required',
    resource: { url: 'https://seller.test/api/preclear?order=1' },
    accepts: [{ scheme: 'exact', network: 'stellar:testnet', amount: '1000000', asset: TESTNET.usdc, payTo: Keypair.random().publicKey(), maxTimeoutSeconds: 120, extra: { areFeesSponsored: true } }],
  };
  let calls = 0;
  const fetchFn = async () => {
    calls += 1;
    return new Response('{}', { status: 402, headers: { 'PAYMENT-REQUIRED': Buffer.from(JSON.stringify(required)).toString('base64') } });
  };
  // The seller asks 0.10 USDC; the cap is 0.05.
  await assert.rejects(buyPreclear({ url: 'https://seller.test/api/preclear', order: 1, secret: Keypair.random().secret(), maxUsdc: 0.05, fetchFn }), /over the spending cap/);
  assert.equal(calls, 1);
  await assert.rejects(buyPreclear({ url: 'https://seller.test/api/preclear', order: 1, secret: null, fetchFn }), /no spending wallet/);
});

test('setup lists encode as the contract reads them', async () => {
  const { arg } = await import('../src/index.js');
  const { Keypair } = await import('@stellar/stellar-sdk');
  const a = Keypair.random().publicKey();
  const j = JSON.parse(JSON.stringify(arg.signers([{ account: a, role: 1 }, { account: a, role: 2 }])));
  assert.equal(j.vec.length, 2);
  assert.deepEqual(j.vec[1].map.map((e) => e.key.symbol), ['account', 'role']);
  assert.equal(JSON.parse(JSON.stringify(arg.addresses([a]))).vec.length, 1);
});

test('escrow code: reads the wasm hash of a deployed escrow', async () => {
  const { escrowCode, isTemplateEscrow } = await import('../src/index.js');
  const hash = 'fd'.repeat(32);
  // The SDK's own server and XDR, so the shape is the real one; only the network answer is ours.
  const { Address, rpc, xdr } = await import('@stellar/stellar-sdk');
  const instance = (executable) => {
    const val = xdr.ScVal.scvContractInstance(new xdr.ScContractInstance({ executable, storage: null }));
    const data = xdr.LedgerEntryData.contractData(new xdr.ContractDataEntry({ ext: xdr.ExtensionPoint.v0(), contract: new Address(TESTNET.escrow).toScAddress(), key: xdr.ScVal.scvLedgerKeyContractInstance(), durability: xdr.ContractDataDurability.persistent, val }));
    return xdr.LedgerEntryData.fromXDR(data.toXDR());
  };
  const server = new rpc.Server('https://rpc.invalid');
  server.getLedgerEntries = async () => ({ entries: [{ val: instance(xdr.ContractExecutable.contractExecutableWasm(Buffer.from(hash, 'hex'))) }] });
  assert.equal(await escrowCode(server, TESTNET.escrow), hash);
  assert.equal(await isTemplateEscrow(server, TESTNET.escrow, hash), true);
  assert.equal(await isTemplateEscrow(server, TESTNET.escrow, 'ab'.repeat(32)), false);
  assert.equal(await escrowCode(server, 'not-a-contract'), null);
  // A token contract isn't a wasm escrow; a node that can't be read is unknown, not foreign.
  server.getLedgerEntries = async () => ({ entries: [{ val: instance(xdr.ContractExecutable.contractExecutableStellarAsset()) }] });
  assert.equal(await isTemplateEscrow(server, TESTNET.escrow, hash), false);
  server.getLedgerEntries = async () => { throw new Error('fetch failed'); };
  assert.equal(await isTemplateEscrow(server, TESTNET.escrow, hash), null);
});

test('buying a pre-clear: another asset, network or recipient is refused before signing', async () => {
  const { buyPreclear } = await import('../src/index.js');
  const { Keypair } = await import('@stellar/stellar-sdk');
  const good = { scheme: 'exact', network: 'stellar:testnet', amount: '100000', asset: TESTNET.usdc, payTo: TESTNET.earnAddress, maxTimeoutSeconds: 120, extra: { areFeesSponsored: true } };
  const offer = (accepts) => async () => new Response('{}', { status: 402, headers: { 'PAYMENT-REQUIRED': Buffer.from(JSON.stringify({ x402Version: 2, error: 'Payment required', resource: { url: TESTNET.preclearUrl }, accepts })).toString('base64') } });
  const secret = Keypair.random().secret();
  const tryWith = (accepts) => buyPreclear({ order: 1, secret, fetchFn: offer(accepts) });
  await assert.rejects(tryWith([{ ...good, asset: 'CCOBXFP7FZBYGFCBNRBT5UZL3AIBHO47UWFKVCSVKHAMUJNJZJIOZPJA' }]), /refused to pay: asset|not allowed|allowedAssets|default assets/);
  await assert.rejects(tryWith([{ ...good, payTo: Keypair.random().publicKey() }]), /refused to pay: recipient/);
  await assert.rejects(tryWith([{ ...good, network: 'stellar:pubnet' }]), /refused to pay: network|not allowed|allowedAssets|default assets/);
  await assert.rejects(tryWith([{ ...good, amount: '0' }]), /refused to pay: a zero amount/);
  // A bad first option next to a good one: the good one is chosen; signing then needs the network,
  // so this stops after selection, past the point a bad option could have been picked.
  let picked = null;
  await buyPreclear({ order: 1, secret, fetchFn: offer([{ ...good, payTo: Keypair.random().publicKey() }, good]) }).catch((e) => (picked = String(e.message)));
  assert.doesNotMatch(picked ?? '', /refused to pay/);
});

test('checks: without the contract preview nothing shows as passed', async () => {
  const { checksFor } = await import('../src/index.js');
  const order = { paid: false, refunded: false, invoice: { invoice_hash: 'aa', amount: '1' }, supplier_approval: { invoice_hash: 'aa', amount: '1' } };
  const c = checksFor(order, null);
  assert.ok(c.every((x) => x.ok === false && x.unknown === true));
  assert.ok(checksFor({ paid: true }, null).every((x) => x.ok));
});

test('the tour retries a network slip but never a refusal', async () => {
  const { retry } = await import('../src/tour.js');
  let n = 0;
  const when = (m) => /fetch failed/.test(m);
  assert.equal(await retry(async () => { if (++n < 3) throw new Error('fetch failed'); return 'ok'; }, { when, waitMs: 1 }), 'ok');
  assert.equal(n, 3);
  n = 0;
  await assert.rejects(retry(async () => { n++; throw new Error('Error(Contract, #23)'); }, { when, waitMs: 1 }), /#23/);
  assert.equal(n, 1);
});

test('orders() reads closed orders once', async () => {
  const { createEscrow } = await import('../src/index.js');
  const esc = createEscrow({ server: {} });
  const asked = [];
  esc.config = async () => ({ next_order_id: 5 });
  esc.getOrder = async (id) => { asked.push(id); return { id }; };
  const all = await esc.orders([{ id: 1, paid: true }, { id: 3, refunded: true }]);
  assert.deepEqual(asked, [2, 4]);
  assert.deepEqual(all.map((o) => o.id), [1, 2, 3, 4]);
});

test('running out of USDC is not mistaken for our own error 10', async () => {
  const { nativeToScVal, Account } = await import('@stellar/stellar-sdk');
  const raw = 'HostError: Error(Contract, #10)';
  const holding = (units) => {
    let n = 0;
    const config = nativeToScVal({ token: TESTNET.usdc });
    return createEscrow({ server: {
      getAccount: async (a) => new Account(a, '1'),
      simulateTransaction: async () => ({ transactionData: 'x', result: { retval: n++ ? nativeToScVal(units, { type: 'i128' }) : config } }),
    } });
  };
  const why = async (units) => contractError(await holding(units).explainCreate(raw, { amount: '50000000' }, TESTNET.readAccount)).name;
  assert.equal(await why(20000000n), 'NotEnoughBalance');
  assert.equal(await why(50000000n), 'BadOrderSigners');
});

test('a call that needs someone else’s signature is refused, not just noted', async () => {
  const { Account } = await import('@stellar/stellar-sdk');
  let mode;
  const with_ = (error) => createEscrow({ server: { getAccount: async (a) => new Account(a, '1'), simulateTransaction: async (tx, r, m) => ((mode = m), { error }) } });
  assert.equal((await with_('HostError: Error(Auth, InvalidAction)').simulateAs('config', [], TESTNET.readAccount)).refusedAuth, true);
  assert.equal(mode, 'enforce');
  assert.equal((await with_('HostError: Error(Contract, #5)').simulateAs('config', [], TESTNET.readAccount)).refusedAuth, false);
});

test('a read costs one request; a call that could be sent still looks the account up', async () => {
  const seen = [];
  const server = {
    getAccount: async (a) => (seen.push('account'), new Account(a, '7')),
    simulateTransaction: async (tx) => (seen.push(`simulate@${tx.sequence}`), { error: 'stop here', _parsed: true }),
  };
  const from = Keypair.random().publicKey();
  const esc = createEscrow({ server, source: from, sign: async () => { throw new Error('must not sign'); } });
  await assert.rejects(esc.config(), /stop here/);
  assert.deepEqual(seen, ['simulate@1']);
  await assert.rejects(esc.commitCount(from, 1, 'ab'.repeat(32)), /stop here/);
  assert.deepEqual(seen.slice(1), ['account', 'simulate@8']);
});

test('judge mode waits for a lagging node instead of reusing an old sequence number', async () => {
  const { steady } = await import('../src/tour.js');
  const id = Keypair.random().publicKey();
  const sent = [];
  let answers = [];
  const server = steady(
    {
      getAccount: async (a) => {
        const next = answers.shift();
        if (next instanceof Error) throw next;
        return new Account(a, next);
      },
      simulateTransaction: async () => ({}),
      getTransaction: async () => ({}),
      sendTransaction: async (tx) => (sent.push(tx.sequence), { status: tx.sequence === '9' ? 'ERROR' : 'PENDING' }),
    },
    { waitMs: 1 },
  );
  await server.sendTransaction({ source: id, sequence: '5' });
  answers = ['4', new Error('Request failed with status code 502'), '4', '5'];
  assert.equal((await server.getAccount(id)).sequenceNumber(), '5');
  assert.equal(answers.length, 0);
  // A refused transaction used nothing up, so there is nothing to wait for.
  await server.sendTransaction({ source: id, sequence: '9' });
  answers = ['5'];
  assert.equal((await server.getAccount(id)).sequenceNumber(), '5');
  // An account this run has not used is taken as it comes, and nothing was sent twice.
  answers = ['1'];
  assert.equal((await server.getAccount(Keypair.random().publicKey())).sequenceNumber(), '1');
  assert.deepEqual(sent, ['5', '9']);
});

const node = (over) => ({ getAccount: async (a) => new Account(a, '1'), simulateTransaction: async () => ({}), getTransaction: async () => ({ status: 'NOT_FOUND' }), sendTransaction: async () => ({ status: 'PENDING', hash: 'h' }), ...over });

test('judge mode asks again when the node says its queue is full', async () => {
  const { steady } = await import('../src/tour.js');
  let n = 0;
  // The node's own answer, word for word: a plain object, not an Error.
  const server = steady(node({ simulateTransaction: async () => { if (++n < 6) throw { code: -32004, message: 'preflight queue full; retry later' }; return { ok: 1 }; } }), { waitMs: 1 });
  assert.deepEqual(await server.simulateTransaction({}), { ok: 1 });
  assert.equal(n, 6);
  // Anything that isn't the network's fault is reported at once.
  n = 0;
  const other = steady(node({ simulateTransaction: async () => { n++; throw new Error('HostError: Error(Contract, #23)'); } }), { waitMs: 1 });
  await assert.rejects(other.simulateTransaction({}), /#23/);
  assert.equal(n, 1);
});

test('a transaction turned away or dropped is offered again, always the same one', async () => {
  const { steady } = await import('../src/tour.js');
  const tx = { source: 'G', sequence: '5' };
  const seen = [];
  const answers = [{ status: 'TRY_AGAIN_LATER', hash: 'h' }, new Error('socket hang up'), { status: 'ERROR', hash: 'h' }];
  let looks = 0;
  const server = steady(
    node({
      sendTransaction: async (t) => { seen.push(t); const a = answers.shift() ?? { status: 'DUPLICATE', hash: 'h' }; if (a instanceof Error) throw a; return a; },
      getTransaction: async () => ({ status: ++looks < 3 ? 'NOT_FOUND' : 'SUCCESS' }),
    }),
    { waitMs: 1, resendMs: 0 },
  );
  // Turned away, then no answer, then refused because it may already be in: so go and look.
  assert.equal((await server.sendTransaction(tx)).status, 'PENDING');
  assert.equal(seen.length, 3);
  while ((await server.getTransaction('h')).status !== 'SUCCESS');
  assert.equal(seen.length, 5); // offered again after each empty look, and not after it landed
  assert.ok(seen.every((t) => t === tx));
});

test('a real refusal is not retried, and a network that stays busy says so', async () => {
  const { steady } = await import('../src/tour.js');
  let n = 0;
  const refused = steady(node({ sendTransaction: async () => (n++, { status: 'ERROR', hash: 'h' }) }), { waitMs: 1 });
  assert.equal((await refused.sendTransaction({ source: 'G', sequence: '5' })).status, 'ERROR');
  assert.equal(n, 1);
  const busy = steady(node({ sendTransaction: async () => ({ status: 'TRY_AGAIN_LATER', hash: 'h' }) }), { waitMs: 1 });
  await assert.rejects(busy.sendTransaction({ source: 'G', sequence: '5' }), /test network is busy/);
});

test('the faucet is asked again when busy, and an account it already funded is fine', async () => {
  const { befriend } = await import('../src/tour.js');
  const run = async (...codes) => { let n = 0; await befriend('G', { waitMs: 1, fetchFn: async () => { const c = codes[n++]; if (!c) throw new Error('fetch failed'); return { ok: c === 200, status: c }; } }); return n; };
  assert.equal(await run(503, 429, 200), 3);
  assert.equal(await run(0, 400), 2);
  await assert.rejects(run(400), /faucet is busy/);
});

test('a node that never catches up is not waited for forever', async () => {
  const { steady } = await import('../src/tour.js');
  let n = 0;
  const server = steady({ getAccount: async (a) => (n++, new Account(a, '1')), simulateTransaction: async () => ({}), getTransaction: async () => ({}), sendTransaction: async () => ({ status: 'PENDING' }) }, { tries: 3, waitMs: 1 });
  const id = Keypair.random().publicKey();
  await server.sendTransaction({ source: id, sequence: '2' });
  n = 0;
  assert.equal((await server.getAccount(id)).sequenceNumber(), '1');
  assert.equal(n, 3);
});
