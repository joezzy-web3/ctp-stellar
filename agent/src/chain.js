// A small client for the escrow, from the agent's side. It reads (by simulation, free) and,
// when the agent's secret is set, signs the agent's own two calls: submit_invoice and
// execute_payment. Nothing else is signed here, and the secret is never returned or logged.
import {
  Address,
  BASE_FEE,
  Contract,
  Keypair,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from '@stellar/stellar-sdk';

const u64 = (n) => nativeToScVal(BigInt(n), { type: 'u64' });
const i128 = (n) => nativeToScVal(BigInt(n), { type: 'i128' });
const addr = (a) => Address.fromString(a).toScVal();
const bytes32 = (hex) => {
  if (!/^[0-9a-f]{64}$/i.test(hex)) throw new Error('expected 32 bytes as 64 hex characters');
  return xdr.ScVal.scvBytes(Buffer.from(hex, 'hex'));
};

/** The contract's Option-like slots come back as ['None'] or ['Some', value]. */
export const slot = (v) => (Array.isArray(v) && v[0] === 'Some' ? v[1] : null);

const hex = (b) => (b && typeof b !== 'string' ? Buffer.from(b).toString('hex') : b);

/** Turns a decoded Order into plain JSON-friendly values. */
export function normalizeOrder(id, o) {
  const inv = slot(o.invoice);
  const appr = slot(o.supplier_approval);
  return {
    id: Number(id),
    supplier: o.supplier,
    receiver: o.receiver,
    approver: o.approver ?? null,
    agent: o.agent,
    referee: o.referee,
    rep: o.rep ?? null,
    expected_qty: Number(o.expected_qty),
    amount: BigInt(o.amount).toString(),
    invoice_by: Number(o.invoice_by),
    accepted: Boolean(o.accepted),
    paid: Boolean(o.paid),
    refunded: Boolean(o.refunded),
    counts_revealed: (o.reveals ?? []).length,
    invoice: inv
      ? { submitted_by: inv.submitted_by, invoice_hash: hex(inv.invoice_hash), amount: BigInt(inv.amount).toString() }
      : null,
    supplier_approval: appr ? { invoice_hash: hex(appr.invoice_hash), amount: BigInt(appr.amount).toString() } : null,
  };
}

export function createChain({ rpcUrl, passphrase, escrow, agentAddress, agentSecret, server, pollMs = 1000 }) {
  const rpcServer = server ?? new rpc.Server(rpcUrl, { allowHttp: rpcUrl.startsWith('http://') });
  const contract = new Contract(escrow);
  const signer = agentSecret ? Keypair.fromSecret(agentSecret) : null;
  const me = signer ? signer.publicKey() : agentAddress;

  async function build(method, args) {
    const account = await rpcServer.getAccount(me);
    return new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: passphrase })
      .addOperation(contract.call(method, ...args))
      .setTimeout(60)
      .build();
  }

  async function read(method, args = []) {
    const sim = await rpcServer.simulateTransaction(await build(method, args));
    if (rpc.Api.isSimulationError(sim)) throw new Error(sim.error);
    return sim.result ? scValToNative(sim.result.retval) : null;
  }

  async function write(method, args) {
    if (!signer) throw new Error('read-only: set CTP_AGENT_SECRET in agent/.env to let the agent sign');
    const tx = await build(method, args);
    const sim = await rpcServer.simulateTransaction(tx);
    // A refusal shows up here, before anything is sent or paid for.
    if (rpc.Api.isSimulationError(sim)) throw new Error(sim.error);
    const prepared = rpc.assembleTransaction(tx, sim).build();
    prepared.sign(signer);
    const sent = await rpcServer.sendTransaction(prepared);
    if (sent.status === 'ERROR') throw new Error(`send failed: ${JSON.stringify(sent.errorResult ?? sent)}`);
    for (let i = 0; i < 60; i++) {
      const got = await rpcServer.getTransaction(sent.hash);
      if (got.status === 'SUCCESS') {
        return { hash: sent.hash, value: got.returnValue ? scValToNative(got.returnValue) : null };
      }
      if (got.status === 'FAILED') throw new Error(`transaction ${sent.hash} failed on-chain`);
      await new Promise((r) => setTimeout(r, pollMs));
    }
    throw new Error(`transaction ${sent.hash} not confirmed yet; check it before trying again`);
  }

  return {
    me,
    canSign: Boolean(signer),
    escrow,
    async config() {
      const c = await read('config');
      return { ...c, hold_secs: Number(c.hold_secs), next_order_id: Number(c.next_order_id) };
    },
    async isAgent(a = me) {
      return Boolean(await read('is_agent', [addr(a)]));
    },
    async getOrder(id) {
      return normalizeOrder(id, await read('get_order', [u64(id)]));
    },
    async preview(id) {
      const p = await read('preview_payment', [u64(id)]);
      return { verdict: Number(p.verdict), codes: (p.codes ?? []).map(Number), paid: p.paid, refunded: p.refunded };
    },
    async submitInvoice(id, invoiceHash, amount) {
      return write('submit_invoice', [addr(me), u64(id), bytes32(invoiceHash), i128(amount)]);
    },
    async executePayment(id, receiptHash) {
      return write('execute_payment', [addr(me), u64(id), bytes32(receiptHash)]);
    },
  };
}
