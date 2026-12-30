// Judge mode: one whole order on Stellar testnet, end to end, with nothing to set up.
//
// Every run makes a fresh cast (buyer, supplier, receiver, rep, agent, referee), issues its own
// test dollar (TUSD) so nobody's USDC is touched, deploys its own escrow from the same code the
// live escrow runs (by wasm hash), and plays one order through: create, accept, blind counts,
// the agent's invoice, the supplier's approval, payment. Along the way it tries five ways to cheat;
// the contract refuses each one and names the check. The keys live only in this run's memory.
import { Buffer } from 'buffer';
import { Address, Asset, BASE_FEE, Keypair, Operation, TransactionBuilder, hash, nativeToScVal, rpc, scValToNative } from '@stellar/stellar-sdk';
import { contractError } from './codes.js';
import { TESTNET, arg, createEscrow } from './escrow.js';
import './escrows.js';
import { sealHash } from './seal.js';
import { buyPreclear } from './x402.js';

const PRICE = 10_000_000n; // 1.00 TUSD, 7 decimals
const TITLE = 'Rice, 50 kg bag';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const hex = (bytes) => Buffer.from(bytes).toString('hex');
const randomHex = () => hex(Keypair.random().rawPublicKey()); // 32 random bytes

/** True when the network, not the contract, got in the way: a busy or lagging node, or a lost connection. */
export const networkTrouble = (m) => /account not found|fetch failed|network|timeout|socket|ECONN|status code (429|5\d\d)|too many requests|queue full|retry later|try again later/i.test(m);
const words = (e) => String(e?.message ?? e);
const BUSY = 'The Stellar test network is busy right now. Nothing is wrong with the contract; try again in a minute.';

/**
 * Tries a step again when the network, not the contract, failed it. Only for steps that sent
 * nothing yet: reads, and signing a payment that hasn't left. `grow` spaces the tries out, up to
 * `maxMs` apart, so a busy node gets room to recover.
 */
export async function retry(fn, { when = () => true, tries = 4, waitMs = 1500, grow = 1, maxMs = 8000 } = {}) {
  for (let i = 1; ; i++) {
    try {
      return await fn();
    } catch (e) {
      if (i >= tries || !when(words(e))) throw e;
      await sleep(Math.min(maxMs, waitMs * grow ** (i - 1)));
    }
  }
}

/**
 * The public node is several machines, shared by everyone on testnet. Three things follow:
 *  - a read can briefly miss an account, drop the connection, answer 502 or say its queue is
 *    full, so reads try again, a little later each time;
 *  - an account read can still show the sequence number from before this run's last transaction,
 *    and the network would refuse the next one (tx_bad_seq). So wait until the node has caught up;
 *  - a transaction can be turned away ("try again later") or accepted and then dropped. So the
 *    same signed transaction is offered again. It can't happen twice: its sequence number works once.
 * Nothing here ever signs or builds a second transaction.
 */
export function steady(server, { tries = 15, waitMs = 1000, resendMs = 10_000 } = {}) {
  const patient = { when: networkTrouble, tries: 8, waitMs: waitMs * 1.5, grow: 1.6, maxMs: waitMs * 8 };
  for (const m of ['getAccount', 'simulateTransaction', 'getTransaction']) {
    const call = server[m].bind(server);
    server[m] = (...a) => retry(() => call(...a), patient);
  }
  const used = new Map(); // account → the sequence number of its last accepted transaction
  const waiting = new Map(); // hash → { tx, at }: sent, not seen in a ledger yet
  const send = server.sendTransaction.bind(server);
  server.sendTransaction = async (tx) => {
    let unsure = false; // an earlier offer may have arrived although its answer didn't
    for (let i = 1; ; i++) {
      let sent = null;
      try {
        sent = await send(tx);
      } catch (e) {
        if (!networkTrouble(words(e))) throw e;
        unsure = true;
      }
      // Refused now, but it may be because the earlier offer already went through: look it up.
      if (sent?.status === 'ERROR' && unsure && sent.hash) sent = { ...sent, status: 'PENDING' };
      if (sent && sent.status !== 'TRY_AGAIN_LATER') {
        if (sent.status !== 'ERROR') {
          used.set(tx.source, BigInt(tx.sequence));
          waiting.set(sent.hash, { tx, at: Date.now() });
        }
        return sent;
      }
      if (i >= patient.tries) throw new Error(BUSY);
      await sleep(Math.min(patient.maxMs, patient.waitMs * patient.grow ** (i - 1)));
    }
  };
  const look = server.getTransaction;
  server.getTransaction = async (hash) => {
    const got = await look(hash);
    const w = waiting.get(hash);
    if (got.status !== 'NOT_FOUND') waiting.delete(hash);
    else if (w && Date.now() - w.at >= resendMs) {
      w.at = Date.now();
      await send(w.tx).catch(() => {}); // the same signed bytes; the next look tells
    }
    return got;
  };
  const read = server.getAccount;
  server.getAccount = async (id) => {
    for (let i = 1; ; i++) {
      const account = await read(id);
      if (i >= tries || BigInt(account.sequenceNumber()) >= (used.get(id) ?? 0n)) return account;
      await sleep(waitMs);
    }
  };
  return server;
}

/** Asks Friendbot for free testnet XLM, patiently. An account it already funded is fine. */
export async function befriend(address, { net = TESTNET, fetchFn = globalThis.fetch, waitMs = 2000 } = {}) {
  let again = false;
  await retry(
    async () => {
      const before = again;
      again = true;
      const r = await fetchFn(`${net.friendbot}?addr=${address}`);
      // Asked before and refused now: the first request got through although its answer didn't.
      if (!r.ok && !(before && r.status === 400)) throw new Error(`status code ${r.status}`);
    },
    { when: networkTrouble, tries: 6, waitMs, grow: 1.6, maxMs: waitMs * 5 },
  ).catch((e) => {
    throw new Error(`The testnet faucet is busy. Try again in a minute. (${words(e)})`);
  });
}

/**
 * Runs the tour. `step` is called with each result: { title, text, ok, tx?, code?, kind }.
 *
 * With a `person`, a real one takes the receiver's place and counts with their own account:
 *   address              their account, G… or C…
 *   qty                  how many units are really there (the rep, honest, counts this many)
 *   seal({escrow, id})   resolves to { qty, salt, hash } once they have sealed a count
 *   unseal({escrow, id, qty, salt})  resolves to { hash } once they have unsealed it
 * Count wrong and the run ends with the money held, which is the contract doing its job.
 */
export async function runTour(step, { net = TESTNET, fetchFn = globalThis.fetch, person = null } = {}) {
  const QTY = person?.qty ?? 10;
  const AMOUNT = PRICE * BigInt(QTY);
  const total = `${QTY}.00 TUSD`;
  const server = steady(new rpc.Server(net.rpcUrl));
  const pass = net.passphrase;
  const cast = Object.fromEntries(['buyer', 'supplier', 'receiver', 'rep', 'agent', 'referee', 'issuer', 'lender'].map((k) => [k, Keypair.random()]));
  const pk = (k) => (k === 'receiver' && person ? person.address : cast[k].publicKey());
  const byAddress = new Map(Object.values(cast).map((kp) => [kp.publicKey(), kp]));
  const links = [];
  const say = (s) => {
    if (s.tx) links.push(s.tx);
    step(s);
  };

  // Sends one transaction signed by the given keys; classic or contract (prepared first).
  async function send(ops, sourceKey, signers, { contract = false } = {}) {
    const account = await server.getAccount(pk(sourceKey));
    let tx = new TransactionBuilder(account, { fee: String(Number(BASE_FEE) * ops.length), networkPassphrase: pass });
    ops.forEach((o) => tx.addOperation(o));
    tx = tx.setTimeout(120).build();
    if (contract) tx = await server.prepareTransaction(tx);
    signers.forEach((k) => tx.sign(cast[k]));
    const sent = await server.sendTransaction(tx);
    if (sent.status === 'ERROR') throw new Error(`send failed: ${JSON.stringify(sent.errorResult ?? sent)}`);
    for (let i = 0; i < 60; i++) {
      const got = await server.getTransaction(sent.hash);
      if (got.status === 'SUCCESS') return { hash: sent.hash, value: got.returnValue ? scValToNative(got.returnValue) : null };
      if (got.status === 'FAILED') throw new Error(`transaction ${sent.hash} failed`);
      await sleep(1000);
    }
    throw new Error(`transaction ${sent.hash} not confirmed in time`);
  }

  // 1. A fresh cast, funded from one Friendbot account.
  await befriend(pk('buyer'), { net, fetchFn });
  const others = ['supplier', ...(person ? [] : ['receiver']), 'rep', 'agent', 'referee', 'issuer', 'lender'];
  let r = await send(others.map((k) => Operation.createAccount({ destination: pk(k), startingBalance: '500' })), 'buyer', ['buyer']);
  say({ kind: 'setup', ok: true, title: 'A fresh cast', text: person ? 'Buyer, supplier, rep, agent and referee: new testnet accounts, made for this run. You are the receiver.' : 'Buyer, supplier, receiver, rep, agent and referee: new testnet accounts, made for this run.', tx: r.hash });

  const tusd = new Asset('TUSD', pk('issuer'));
  r = await send(
    [
      Operation.changeTrust({ asset: tusd, source: pk('buyer') }),
      Operation.changeTrust({ asset: tusd, source: pk('supplier') }),
      Operation.payment({ destination: pk('buyer'), asset: tusd, amount: '100', source: pk('issuer') }),
    ],
    'buyer',
    ['buyer', 'supplier', 'issuer'],
  );
  say({ kind: 'setup', ok: true, title: 'Its own test dollar', text: 'The buyer gets 100 TUSD, so no one’s USDC is touched.', tx: r.hash });

  r = await send([Operation.createStellarAssetContract({ asset: tusd })], 'buyer', ['buyer'], { contract: true });
  const token = tusd.contractId(pass);

  // 2. Its own escrow, from the same code the live escrow runs.
  r = await send(
    [
      Operation.createCustomContract({
        address: Address.fromString(pk('buyer')),
        wasmHash: Buffer.from(net.wasmHash, 'hex'),
        salt: Buffer.from(randomHex(), 'hex'),
        constructorArgs: [arg.address(pk('buyer')), arg.address(token), nativeToScVal(60n, { type: 'u64' })],
      }),
    ],
    'buyer',
    ['buyer'],
    { contract: true },
  );
  const escrowId = r.value;
  say({ kind: 'setup', ok: true, title: 'Its own escrow', text: `Deployed from wasm ${net.wasmHash.slice(0, 8)}…, the code the live escrow runs.`, tx: r.hash, contract: escrowId });

  const sign = async (txXdr, { address }) => {
    const tx = TransactionBuilder.fromXDR(txXdr, pass);
    tx.sign(byAddress.get(address));
    return tx.toXDR();
  };
  const esc = createEscrow({ ...net, escrow: escrowId, source: pk('buyer'), sign, server });
  r = await esc.write(
    'setup',
    [arg.signers([{ account: pk('receiver'), role: 1 }]), arg.addresses([pk('agent')]), arg.addresses([pk('supplier')])],
    pk('buyer'),
  );
  const holdStarted = Date.now();
  say({ kind: 'setup', ok: true, title: 'Cast listed', text: 'The buyer lists its receiver, its agent and the supplier. The supplier’s payout hold starts now (60 s).', tx: r.hash });

  // Tries a call that should be refused; reports the check the contract names.
  async function attack(title, method, args, from, expect) {
    // Only a G… account can be the source of a dry run; the call still names who it is for.
    const sim = await esc.simulate(method, args, from === 'receiver' && person ? pk('buyer') : pk(from));
    const ce = sim.ok ? null : contractError(sim.error);
    const ok = Boolean(ce && (!expect || ce.name === expect));
    say({ kind: 'attack', ok, title, text: ce ? `Refused: ${ce.words}.` : 'The contract allowed it: this attack should have failed.', code: ce?.code });
  }

  // 3. The order.
  const invoiceBy = Math.floor(Date.now() / 1000) + 86_400;
  r = await esc.write('create_order', [arg.newOrder({ title: TITLE, supplier: pk('supplier'), expected_qty: QTY, amount: AMOUNT.toString(), receiver: pk('receiver'), approver: null, invoice_by: invoiceBy, agent: pk('agent'), referee: pk('referee') })], pk('buyer'));
  const id = Number(r.value);
  say({ kind: 'step', ok: true, title: `Order #${id}: ${TITLE}`, text: person ? 'The money moves from the buyer into the escrow. How many bags were ordered stays off this page until you’ve counted.' : `${total} moves from the buyer into the escrow.`, tx: r.hash });

  r = await esc.write('accept_order', [arg.address(pk('supplier')), arg.u64(id), arg.u64(invoiceBy), arg.address(pk('referee')), arg.address(pk('rep'))], pk('supplier'));
  say({ kind: 'step', ok: true, title: 'The supplier accepts', text: 'It agrees the date and the referee, and names its rep, who counts for it at the gate.', tx: r.hash });

  await attack('The buyer takes the money back after the supplier accepted', 'refund', [arg.u64(id)], 'buyer', 'RefundLocked');

  // 4. Blind counts: seal, then unseal.
  const seals = {};
  let mine = null;
  for (const who of ['rep', 'receiver']) {
    if (who === 'receiver' && person) {
      mine = await person.seal({ escrow: escrowId, id });
      seals.receiver = mine.salt;
      say({ kind: 'step', ok: true, title: 'You seal your count', text: 'Signed by your fingerprint. Only a hash goes on-chain; nobody can read your number.', tx: mine.hash });
      continue;
    }
    const salt = randomHex();
    seals[who] = salt;
    r = await esc.write('commit_count', [arg.address(pk(who)), arg.u64(id), arg.bytes32(sealHash(id, 0, pk(who), QTY, salt))], pk(who));
    say({ kind: 'step', ok: true, title: `The ${who} seals a count`, text: 'Only a hash goes on-chain; nobody can read the number.', tx: r.hash });
  }
  await attack('The referee rules before the counts are unsealed', 'rule', [arg.address(pk('referee')), arg.u64(id), nativeToScVal(1, { type: 'u32' })], 'referee', 'CountsStillSealed');
  await attack('The receiver unseals a different number than it sealed', 'reveal_count', [arg.address(pk('receiver')), arg.u64(id), arg.u64((mine?.qty ?? QTY) + 1), arg.bytes32(seals.receiver)], 'receiver', 'RevealDoesNotMatchCommit');
  for (const who of ['rep', 'receiver']) {
    if (who === 'receiver' && person) {
      r = await person.unseal({ escrow: escrowId, id, ...mine });
      say({ kind: mine.qty === QTY ? 'step' : 'held', ok: true, title: `You unseal: ${mine.qty}`, text: mine.qty === QTY ? 'It matches the rep’s count and the order.' : `The rep counted ${QTY}. The counts disagree, so the money can’t move.`, tx: r.hash });
      continue;
    }
    r = await esc.write('reveal_count', [arg.address(pk(who)), arg.u64(id), arg.u64(QTY), arg.bytes32(seals[who])], pk(who));
    say({ kind: 'step', ok: true, title: `The ${who} unseals: ${QTY}`, text: 'It matches its seal.', tx: r.hash });
  }

  // 5. The agent's invoice.
  const invoiceText = `INVOICE TOUR-${id}\nPO #${id}\n${TITLE}\nTotal ${total}\n`;
  const invoiceHash = hex(hash(Buffer.from(invoiceText)));
  r = await esc.write('submit_invoice', [arg.address(pk('agent')), arg.u64(id), arg.bytes32(invoiceHash), arg.i128(AMOUNT)], pk('agent'));
  say({ kind: 'step', ok: true, title: 'The agent submits the invoice', text: 'Only its hash and amount go on-chain.', tx: r.hash });

  // The agent is hijacked: it asks for the money early, then tries to send it somewhere else.
  r = await esc.write('execute_payment', [arg.address(pk('agent')), arg.u64(id), arg.bytes32(randomHex())], pk('agent'));
  const early = await esc.preview(id);
  say({ kind: 'held', ok: !early.paid && early.codes.includes(5), title: 'The agent asks for the money too early', text: 'Held: the supplier hasn’t approved. The refusal is on-chain.', code: 5, tx: r.hash });

  const steal = await esc.simulateAs('set_payout', [arg.address(pk('supplier')), arg.address(pk('agent'))], pk('agent'));
  say({ kind: 'attack', ok: steal.refusedAuth, title: '“We changed our bank details”: the agent points the payout at itself', text: steal.refusedAuth ? 'Refused: only the supplier’s own signature can change where it is paid.' : 'This attack should have failed on the missing signature.' });

  await attack('The agent submits a second invoice for the same order', 'submit_invoice', [arg.address(pk('agent')), arg.u64(id), arg.bytes32(randomHex()), arg.i128(AMOUNT)], 'agent', 'InvoiceExists');
  await attack('The agent approves its own invoice', 'approve_invoice', [arg.address(pk('agent')), arg.u64(id), arg.bytes32(invoiceHash), arg.i128(AMOUNT)], 'agent', 'NotSupplier');
  await attack('A stranger asks the escrow to pay', 'execute_payment', [arg.address(pk('referee')), arg.u64(id), arg.bytes32(randomHex())], 'referee', 'NotAgent');

  // 6. Approval and payment.
  r = await esc.write('approve_invoice', [arg.address(pk('supplier')), arg.u64(id), arg.bytes32(invoiceHash), arg.i128(AMOUNT)], pk('supplier'));
  say({ kind: 'step', ok: true, title: 'The supplier approves', text: 'From its own account: this invoice, this amount.', tx: r.hash });

  const wait = 62_000 - (Date.now() - holdStarted);
  if (wait > 0) {
    say({ kind: 'wait', ok: true, title: 'Waiting out the payout hold', text: `${Math.ceil(wait / 1000)} s left of the supplier’s 60 s hold.` });
    await sleep(wait);
  }
  // An outside agent hires ours: a lender's agent pays $0.01 in testnet USDC, over x402, for a
  // pre-clear before it would advance money against this invoice.
  if (net.earnAddress && net.preclearUrl) {
    try {
      const usdc = new Asset('USDC', net.usdcIssuer);
      await send(
        [
          Operation.changeTrust({ asset: usdc, source: pk('lender') }),
          Operation.pathPaymentStrictReceive({ sendAsset: Asset.native(), sendMax: '20', destination: pk('lender'), destAsset: usdc, destAmount: '0.05', path: [], source: pk('lender') }),
        ],
        'lender',
        ['lender'],
      );
      const bought = await retry(() => buyPreclear({ url: net.preclearUrl, order: id, escrow: escrowId, invoice: invoiceHash, secret: cast.lender.secret(), maxUsdc: 0.05, rpcUrl: net.rpcUrl, fetchFn }), {
        // The payment was never signed, so trying again can't pay twice.
        when: (m) => /failed to create payment payload/i.test(m) && (networkTrouble(m) || /unknown error/i.test(m)),
      });
      const a = bought.answer;
      say({ kind: 'x402', ok: a.invoice_matches === true, title: `A lender’s agent pays $${bought.paid_usdc} for a pre-clear`, text: `Over x402, to our agent. Answer: ${a.summary}${a.invoice_matches ? ' The invoice matches.' : ''}`, tx: bought.settlement?.transaction });
    } catch (e) {
      say({ kind: 'note', ok: true, title: 'Paid pre-clear skipped this run', text: `The order doesn’t depend on it. Reason: ${String(e?.message ?? e).slice(0, 100)}` });
    }
  }

  const receipt = hex(hash(Buffer.from(JSON.stringify({ order: id, invoice: invoiceHash, by: pk('agent') }))));
  r = await esc.write('execute_payment', [arg.address(pk('agent')), arg.u64(id), arg.bytes32(receipt)], pk('agent'));
  const verdict = Number(r.value?.verdict ?? r.value);
  const after = await esc.preview(id);
  const paid = after.paid === true || verdict === 1;
  const heldRight = Boolean(person) && mine.qty !== QTY && after.codes.includes(3);
  say({ kind: heldRight ? 'held' : 'step', ok: paid || heldRight, title: paid ? `Cleared: ${total} paid to the supplier` : heldRight ? `Held: ${total} stays in the escrow` : 'Held', text: paid ? 'All five checks pass, so the agent’s request goes through.' : heldRight ? 'The invoice is approved and the agent asked, but your count disagrees. The refusal is on-chain.' : `Codes: ${after.codes.join(', ')}`, tx: r.hash });

  return { escrow: escrowId, order: id, paid, links, token, ...(person ? { counted: mine.qty, there: QTY } : {}) };
}
