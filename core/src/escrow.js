// The escrow client. Works in Node and in the browser. Reads are simulations (free, nothing
import { Buffer } from 'buffer';
// sent). Writes take a `sign` function (transaction XDR in, signed XDR out), so the same
// code serves the agent's own key, a wallet such as Freighter, or nothing at all (read-only).
import { Account, Address, BASE_FEE, Contract, StrKey, TransactionBuilder, nativeToScVal, rpc, scValToNative, xdr } from '@stellar/stellar-sdk';

export const TESTNET = {
  rpcUrl: 'https://soroban-testnet.stellar.org',
  passphrase: 'Test SDF Network ; September 2015',
  escrow: 'CCJEIVBDE7UDXRCPX6UV7NYDKVEUJO7GZ6BCNWSPEU5DJCHIUZ2QOVEN',
  // The escrow's code, already uploaded: judge mode deploys its own copy from this hash.
  wasmHash: '56c09fbffbe24b3fc751e79e3c06593c8ce9164d6a4c2551de786af9ae174aa4',
  // OpenZeppelin's smart account, as Smart Account Kit deploys it: what a fingerprint counter uses.
  touchWasm: 'c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1',
  friendbot: 'https://friendbot.stellar.org',
  // Where the agent's paid pre-clear (x402) is paid to: its earnings wallet, kept apart from
  // every key that signs escrow calls.
  earnAddress: 'GDT2RBCNJXUARN4R34NMIROY5NWA46QEZDAP7LMNLABUC35EF6AOGU7P',
  preclearUrl: 'https://cleartopay-stellar.vercel.app/api/preclear',
  usdc: 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA',
  usdcIssuer: 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5',
  // Any funded account can be the source of a read-only simulation; this is the listed agent.
  readAccount: 'GBNUU46I3YBU2APXW7NRUINKG7VED2XOJDD7GUH7XCVY3X6TQADFLOYH',
  explorer: 'https://stellar.expert/explorer/testnet',
};

export const arg = {
  u64: (n) => nativeToScVal(BigInt(n), { type: 'u64' }),
  i128: (n) => nativeToScVal(BigInt(n), { type: 'i128' }),
  address: (a) => Address.fromString(a).toScVal(),
  bytes32: (hex) => {
    if (!/^[0-9a-f]{64}$/i.test(hex)) throw new Error('expected 32 bytes as 64 hex characters');
    return xdr.ScVal.scvBytes(Buffer.from(hex, 'hex'));
  },
};

/**
 * NewOrder as the contract reads it: a map with symbol keys in sorted order.
 * An absent approver is Option::None, which is a void value.
 */
arg.newOrder = (p) => {
  const fields = {
    title: xdr.ScVal.scvString(String(p.title ?? '')),
    agent: arg.address(p.agent),
    amount: arg.i128(p.amount),
    approver: p.approver ? arg.address(p.approver) : xdr.ScVal.scvVoid(),
    expected_qty: arg.u64(p.expected_qty),
    invoice_by: arg.u64(p.invoice_by),
    receiver: arg.address(p.receiver),
    referee: arg.address(p.referee),
    supplier: arg.address(p.supplier),
  };
  return xdr.ScVal.scvMap(
    Object.keys(fields)
      .sort()
      .map((k) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(k), val: fields[k] })),
  );
};

/** The contract refuses an empty title or one over this many bytes (UTF-8). */
export const MAX_TITLE_BYTES = 64;
export const titleBytes = (t) => new TextEncoder().encode(String(t ?? '')).length;

/** Role numbers as the contract stores them. */
export const ROLE = { 1: 'Receiver', 2: 'Approver', 3: 'Supplier rep' };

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
    rep_sealed: Boolean(o.rep_sealed),
    ruled_delivered: Boolean(o.ruled_delivered),
    title: o.title != null ? String(o.title) : '',
    counts_revealed: (o.reveals ?? []).length,
    recounts: Number(o.recounts ?? 0),
    commits: (o.commits ?? []).map((c) => ({ signer: c.signer, role: Number(c.role), hash: hex(c.hash) })),
    reveals: (o.reveals ?? []).map((r) => ({ signer: r.signer, role: Number(r.role), qty: Number(r.qty) })),
    invoice: inv
      ? { submitted_by: inv.submitted_by, invoice_hash: hex(inv.invoice_hash), amount: BigInt(inv.amount).toString() }
      : null,
    supplier_approval: appr ? { invoice_hash: hex(appr.invoice_hash), amount: BigInt(appr.amount).toString() } : null,
  };
}

export function createEscrow({ rpcUrl = TESTNET.rpcUrl, passphrase = TESTNET.passphrase, escrow = TESTNET.escrow, source = TESTNET.readAccount, sign = null, server, pollMs = 1000 } = {}) {
  const rpcServer = server ?? new rpc.Server(rpcUrl, { allowHttp: rpcUrl.startsWith('http://') });
  const contract = new Contract(escrow);

  const call = (account, method, args) =>
    new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: passphrase })
      .addOperation(contract.call(method, ...args))
      .setTimeout(60)
      .build();

  /** A call `from` could really send: it needs the account's current sequence number. */
  const build = async (method, args, from = source) => call(await rpcServer.getAccount(from), method, args);

  /** A read is only ever simulated, and simulation ignores the sequence number, so don't look it up. */
  async function read(method, args = []) {
    const sim = await rpcServer.simulateTransaction(call(new Account(source, '0'), method, args));
    if (rpc.Api.isSimulationError(sim)) throw new Error(sim.error);
    return sim.result ? scValToNative(sim.result.retval) : null;
  }

  /** Simulates a call as `from` without sending it: what a judge sees for an attack. */
  async function simulate(method, args, from) {
    const sim = await rpcServer.simulateTransaction(await build(method, args, from));
    if (rpc.Api.isSimulationError(sim)) return { ok: false, error: sim.error };
    return { ok: true, value: sim.result ? scValToNative(sim.result.retval) : null };
  }

  /**
   * Dry-runs a call with only `from`'s own signature on it. An ordinary dry run just notes which
   * other signatures would be needed; this one refuses, as the network would, when one is missing.
   */
  async function simulateAs(method, args, from) {
    const sim = await rpcServer.simulateTransaction(await build(method, args, from), undefined, 'enforce');
    if (!rpc.Api.isSimulationError(sim)) return { ok: true, refusedAuth: false };
    return { ok: false, error: sim.error, refusedAuth: /Error\(Auth,/.test(sim.error) };
  }

  /** `onSent(hash)` runs once the network has the transaction, before it is confirmed. */
  async function write(method, args, from, { onSent } = {}) {
    if (!sign) throw new Error('read-only: no signer');
    if (StrKey.isValidContract(from)) throw new Error('A fingerprint account only counts. Connect a wallet for this.');
    const tx = await build(method, args, from);
    const sim = await rpcServer.simulateTransaction(tx);
    // A refusal shows up here, before anything is sent or paid for.
    if (rpc.Api.isSimulationError(sim)) throw new Error(sim.error);
    const prepared = rpc.assembleTransaction(tx, sim).build();
    const signedXdr = await sign(prepared.toXDR(), { networkPassphrase: passphrase, address: from });
    const signed = TransactionBuilder.fromXDR(signedXdr, passphrase);
    const sent = await rpcServer.sendTransaction(signed);
    if (sent.status === 'ERROR') throw new Error(`send failed: ${JSON.stringify(sent.errorResult ?? sent)}`);
    onSent?.(sent.hash);
    for (let i = 0; i < 60; i++) {
      const got = await rpcServer.getTransaction(sent.hash);
      if (got.status === 'SUCCESS') return { hash: sent.hash, value: got.returnValue ? scValToNative(got.returnValue) : null };
      if (got.status === 'FAILED') throw new Error(`transaction ${sent.hash} failed on-chain`);
      await new Promise((r) => setTimeout(r, pollMs));
    }
    throw new Error(`transaction ${sent.hash} not confirmed yet; check it before trying again`);
  }

  return {
    escrow,
    server: rpcServer,
    read,
    simulate,
    simulateAs,
    write,
    async config() {
      const c = await read('config');
      return { ...c, hold_secs: Number(c.hold_secs), next_order_id: Number(c.next_order_id) };
    },
    async isAgent(a) {
      return Boolean(await read('is_agent', [arg.address(a)]));
    },
    /** 1 Receiver, 2 Approver, 3 Supplier rep, or null for an account with no role. */
    async signerRole(a) {
      const r = await read('get_signer', [arg.address(a)]);
      return r == null ? null : Number(r);
    },
    /** The registered supplier record, or null when the account isn't a supplier here. */
    async supplier(a) {
      try {
        const s = await read('get_supplier', [arg.address(a)]);
        return { payout: s.payout, payout_set_at: Number(s.payout_set_at) };
      } catch (e) {
        if (/#5\b/.test(String(e?.message ?? e))) return null;
        throw e;
      }
    },
    /**
     * Error 10 has two meanings: ours (bad counters) and the token's (not enough balance), and the
     * node doesn't say which. So look at the buyer's balance, and say so when that's the reason.
     */
    async explainCreate(error, p, from) {
      if (!/Error\(Contract, #10\)/.test(error)) return error;
      try {
        const { token } = await read('config');
        const sim = await rpcServer.simulateTransaction(
          new TransactionBuilder(await rpcServer.getAccount(source), { fee: BASE_FEE, networkPassphrase: passphrase })
            .addOperation(new Contract(token).call('balance', arg.address(from)))
            .setTimeout(60)
            .build(),
        );
        if (rpc.Api.isSimulationError(sim)) return error;
        return BigInt(scValToNative(sim.result.retval)) < BigInt(p.amount) ? `not enough balance: ${error}` : error;
      } catch {
        return error;
      }
    },
    /** Buyer only (the escrow admin). Locks `amount` from the buyer into the escrow. */
    async createOrder(p, from) {
      try {
        return await write('create_order', [arg.newOrder(p)], from);
      } catch (e) {
        throw new Error(await this.explainCreate(String(e?.message ?? e), p, from));
      }
    },
    /**
     * Supplier only. Agrees the date and the referee it was shown, and names who counts for the
     * supplier at the gate. If the buyer changed either one meanwhile, the contract refuses.
     */
    async acceptOrder(supplier, id, { invoiceBy, referee, rep }) {
      return write('accept_order', [arg.address(supplier), arg.u64(id), arg.u64(invoiceBy), arg.address(referee), arg.address(rep)], supplier);
    },
    /** Supplier only. Approves this exact invoice (by its sha256) and the amount it agrees to be paid. */
    async approveInvoice(supplier, id, invoiceHashHex, amount) {
      return write('approve_invoice', [arg.address(supplier), arg.u64(id), arg.bytes32(invoiceHashHex), arg.i128(amount)], supplier);
    },
    /** Referee only. 1: the goods were delivered. 2: the money goes back to the buyer. */
    async rule(referee, id, ruling) {
      return write('rule', [arg.address(referee), arg.u64(id), nativeToScVal(ruling, { type: 'u32' })], referee);
    },
    /** A counter seals its count: only the hash goes on-chain. */
    async commitCount(signerAddr, id, sealHex) {
      return write('commit_count', [arg.address(signerAddr), arg.u64(id), arg.bytes32(sealHex)], signerAddr);
    },
    /** A counter unseals: the number and the salt, which must match its seal. */
    async revealCount(signerAddr, id, qty, saltHex) {
      return write('reveal_count', [arg.address(signerAddr), arg.u64(id), arg.u64(qty), arg.bytes32(saltHex)], signerAddr);
    },
    /**
     * Asks the escrow to pay a cleared order. The agent that invoiced, the supplier or the buyer
     * may ask; the money only ever goes to the supplier's payout account, and only if every check
     * passes. `receiptHex` is the sha256 of the caller's own receipt, stored with the decision.
     */
    async executePayment(caller, id, receiptHex) {
      return write('execute_payment', [arg.address(caller), arg.u64(id), arg.bytes32(receiptHex)], caller);
    },
    async getOrder(id) {
      return normalizeOrder(id, await read('get_order', [arg.u64(id)]));
    },
    async preview(id) {
      const p = await read('preview_payment', [arg.u64(id)]);
      return { verdict: Number(p.verdict), codes: (p.codes ?? []).map(Number), paid: p.paid, refunded: p.refunded };
    },
    /** Every order. A paid or refunded order never changes again, so pass the `closed` ones already read. */
    async orders(closed = []) {
      const { next_order_id: next } = await this.config();
      const have = new Map(closed.map((o) => [o.id, o]));
      const ids = Array.from({ length: next - 1 }, (_, i) => i + 1);
      return Promise.all(ids.map((id) => have.get(id) ?? this.getOrder(id)));
    },
  };
}
