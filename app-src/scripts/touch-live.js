// Fingerprint counting, for real, on Stellar testnet: `npm run touch-live`.
// Two passkeys (in software, standing in for two phones) make their own accounts, count one
// order on a fresh escrow, and the supplier's rep and the receiver never hold a wallet or a key.
// It also tries to seal for someone else. Every key is new and lives only in this run.
import { Asset, Keypair, TransactionBuilder, hash, rpc } from '@stellar/stellar-sdk';
import { MemoryStorage } from 'smart-account-kit';
import { TESTNET, arg, createEscrow, deployEscrow, retry, runTour, sealHash } from '@ctp/core';
import { createTouch } from '../src/touch-kit.js';
import { badCounter } from '../src/touch.js';
import { softPasskey } from '../test/soft-passkey.js';

const say = (t, hash) => console.log(`✓ ${t}${hash ? `\n    ${TESTNET.explorer}/tx/${hash}` : ''}`);
const must = (ok, what) => { if (!ok) throw new Error(what); };
const server = new rpc.Server(TESTNET.rpcUrl);
for (const m of ['getAccount', 'simulateTransaction', 'getTransaction']) {
  const call = server[m].bind(server);
  server[m] = (...a) => retry(() => call(...a), { when: (e) => /account not found|fetch failed|network|timeout|socket|ECONN/i.test(e) });
}
const keys = Object.fromEntries(['buyer', 'supplier', 'agent', 'referee'].map((k) => [k, Keypair.random()]));
const pk = (k) => keys[k].publicKey();
for (const k of ['buyer', 'supplier', 'agent']) {
  await retry(async () => must((await fetch(`${TESTNET.friendbot}?addr=${pk(k)}`)).ok, 'Friendbot is busy'), { waitMs: 5000 });
}
const sign = async (x, { address }) => {
  const tx = TransactionBuilder.fromXDR(x, TESTNET.passphrase);
  tx.sign(Object.values(keys).find((k) => k.publicKey() === address));
  return tx.toXDR();
};

const phone = () => createTouch({ webAuthn: softPasskey(), storage: new MemoryStorage(), rpId: 'localhost' });
const people = { receiver: phone(), rep: phone() };
const addr = {};
for (const [name, t] of Object.entries(people)) {
  const r = await t.create();
  addr[name] = r.address;
  must((await badCounter(server, r.address)) === null, `${name}'s account does not run the expected code`);
  say(`${name}: one touch, own account ${r.address.slice(0, 6)}…${r.address.slice(-4)}`, r.hash);
}

// Paid in test XLM, so the run needs nobody’s USDC.
const { escrow } = await deployEscrow({ admin: pk('buyer'), sign, server, token: Asset.native().contractId(TESTNET.passphrase) });
const esc = createEscrow({ ...TESTNET, escrow, source: pk('buyer'), sign, server });
await esc.write('setup', [arg.signers([]), arg.addresses([pk('agent')]), arg.addresses([pk('supplier')])], pk('buyer'));
const listed = Date.now(); // the supplier's payout hold starts once this lands
let r = await esc.write('add_signer', [arg.address(addr.receiver), arg.role(1)], pk('buyer'));
say('The buyer lists the receiver’s fingerprint account', r.hash);

const QTY = 10;
const order = { title: 'Rice, 50 kg bag', supplier: pk('supplier'), expected_qty: QTY, amount: '100000000', receiver: addr.receiver, approver: null, invoice_by: Math.floor(Date.now() / 1000) + 86_400, agent: pk('agent'), referee: pk('referee') };
r = await esc.createOrder(order, pk('buyer'));
const id = Number(r.value);
await esc.acceptOrder(pk('supplier'), id, { invoiceBy: order.invoice_by, referee: order.referee, rep: addr.rep });
say(`Order #${id}: 10 bags, both counters are fingerprint accounts`, r.hash);

// Someone else's touch: the rep's phone tries to seal the receiver's count.
const salt = Object.fromEntries(['receiver', 'rep'].map((k) => [k, Keypair.random().rawPublicKey()]).map(([k, b]) => [k, Buffer.from(b).toString('hex')]));
const seal = (k) => sealHash(id, 0, addr[k], QTY, salt[k]);
const cheat = await people.rep.commitCount(escrow, addr.receiver, id, seal('receiver')).then(() => null, (e) => e);
must(cheat, 'the rep sealed the receiver’s count');
must((await esc.orders()).find((o) => o.id === id).commits.length === 0, 'a refused seal landed on-chain');
say(`The rep’s phone cannot seal for the receiver: ${String(cheat.message).slice(0, 90)}`);

for (const k of ['receiver', 'rep']) say(`${k}: seals with a touch`, (await people[k].commitCount(escrow, addr[k], id, seal(k))).hash);
for (const k of ['receiver', 'rep']) say(`${k}: unseals with a touch`, (await people[k].revealCount(escrow, addr[k], id, QTY, salt[k])).hash);

const o = (await esc.orders()).find((x) => x.id === id);
must(o.reveals.length === 2 && o.reveals.every((c) => c.qty === QTY), 'the counts did not land');
say('Both counts are on-chain and agree');

const invoice = Buffer.from(hash(Buffer.from(`INVOICE TOUCH-${id}`))).toString('hex');
await esc.write('submit_invoice', [arg.address(pk('agent')), arg.u64(id), arg.bytes32(invoice), arg.i128(order.amount)], pk('agent'));
await esc.write('approve_invoice', [arg.address(pk('supplier')), arg.u64(id), arg.bytes32(invoice), arg.i128(order.amount)], pk('supplier'));
await new Promise((ok) => setTimeout(ok, Math.max(0, 75_000 - (Date.now() - listed)))); // 60 s, with room to spare: asking right as it ends can fail
r = await esc.executePayment(pk('agent'), id, Buffer.from(Keypair.random().rawPublicKey()).toString('hex'));
must((await esc.preview(id)).paid, 'the order was not paid');
say('Cleared: the supplier is paid', r.hash);

// Judge mode with a person in it: the same tour, where the receiver is a passkey account. Once it
// counts right and the supplier is paid; once it counts two short and the money stays put.
for (const [there, counted] of [[11, 11], [12, 10]]) {
  const saltP = Buffer.from(Keypair.random().rawPublicKey()).toString('hex');
  const res = await runTour((x) => {
    must(x.ok, `${x.title}: ${x.text}`);
    console.log(`  ${x.kind === 'attack' ? 'refused' : x.kind === 'held' ? 'held' : 'ok'}  ${x.title}${x.tx ? `\n    ${TESTNET.explorer}/tx/${x.tx}` : ''}`);
    if (process.env.STEPS_JSON) console.log(`STEP ${JSON.stringify(x)}`);
  }, {
    person: {
      address: addr.receiver,
      qty: there,
      seal: async (t) => ({ qty: counted, salt: saltP, hash: (await people.receiver.commitCount(t.escrow, addr.receiver, t.id, sealHash(t.id, 0, addr.receiver, counted, saltP))).hash }),
      unseal: (t) => people.receiver.revealCount(t.escrow, addr.receiver, t.id, t.qty, t.salt),
    },
  });
  must(res.counted === counted && res.there === there && res.paid === (counted === there), 'the ending does not match the count');
  if (process.env.STEPS_JSON) console.log(`RESULT ${JSON.stringify(res)}`);
  say(res.paid ? 'Judge mode, counted right by a person: the supplier is paid' : 'Judge mode, counted wrong by a person: the money stayed in the escrow');
}
