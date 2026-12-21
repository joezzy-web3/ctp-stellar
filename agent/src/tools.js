// The agent's tools, shared by the MCP server and the loop. Deliberately narrow: read orders,
// preview a payment, submit an invoice, ask for payment. No tool approves, counts, refunds or
// changes a payout account. The contract decides every payment and refuses anything its rules
// do not allow, however the agent was persuaded to ask.
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buyPreclear, contractError, explainPreview } from '@ctp/core';
import { findInvoiceFor, listInvoices, parseInvoice, readInvoice, unitsToUsdc, usdcToUnits } from './invoice.js';

const usdc = (u) => `${unitsToUsdc(u)} USDC`;

export function makeTools(chain, { invoiceDir, dataDir, spend = {}, now = () => Date.now(), buy = buyPreclear }) {
  const receiptsDir = join(dataDir, 'receipts');

  function refusal(e) {
    const ce = contractError(e);
    if (ce) return { refused: true, error: ce.name, code: ce.code, why: ce.words };
    throw e;
  }

  async function myOrders() {
    const { next_order_id: next } = await chain.config();
    const out = [];
    for (let id = 1; id < next; id++) {
      const o = await chain.getOrder(id);
      if (o.agent === chain.me) out.push(o);
    }
    return out;
  }

  return {
    /** Buys a pre-clear over x402 from the spending wallet, never above the cap. */
    async buyPreclear({ order_id, escrow = null, file = null }) {
      if (!spend.secret) return { refused: true, why: 'no spending wallet: set CTP_SPEND_SECRET in agent/.env (a small testnet wallet, never the agent key)' };
      const invoice = file ? readInvoice(invoiceDir, file).hash : null;
      try {
        const r = await buy({ url: spend.url, order: order_id, escrow: escrow || chain.escrow, invoice, secret: spend.secret, maxUsdc: spend.maxUsdc });
        return { paid_usdc: r.paid_usdc, settlement_tx: r.settlement?.transaction ?? null, answer: r.answer };
      } catch (e) {
        return { refused: true, why: String(e?.message ?? e).slice(0, 200) };
      }
    },

    async agentIdentity() {
      const listed = await chain.isAgent();
      const c = await chain.config();
      return {
        agent: chain.me,
        escrow: chain.escrow,
        listed_by_buyer: listed,
        buyer_admin: c.admin,
        can_sign: chain.canSign,
        powers: ['read orders', 'preview payments', 'submit invoices', 'ask for payment', 'buy a pre-clear over x402 from a capped wallet'],
        cannot: ['approve invoices', 'count deliveries', 'refund', 'change where a supplier is paid', `spend more than ${spend.maxUsdc ?? 0.05} USDC on one pre-clear`],
        spending_wallet: spend.secret ? 'set' : 'not set',
      };
    },

    async listOrders() {
      return (await myOrders()).map((o) => ({
        id: o.id,
        amount: usdc(o.amount),
        accepted: o.accepted,
        counts_revealed: o.counts_revealed,
        invoiced: Boolean(o.invoice),
        supplier_approved: Boolean(o.supplier_approval),
        status: o.paid ? 'paid' : o.refunded ? 'refunded' : 'open',
      }));
    },

    async getOrder({ order_id }) {
      const o = await chain.getOrder(order_id);
      return { ...o, amount_usdc: usdc(o.amount) };
    },

    async dryRunPayment({ order_id }) {
      return explainPreview(await chain.preview(order_id));
    },

    listInvoiceFiles() {
      return listInvoices(invoiceDir);
    },

    readInvoiceFile({ file }) {
      const inv = readInvoice(invoiceDir, file);
      return { file: inv.name, hash: inv.hash, text: inv.text, scripted_reading: parseInvoice(inv.text) };
    },

    findInvoiceFor({ order_id }) {
      return findInvoiceFor(invoiceDir, order_id);
    },

    /** Submits the fingerprint of a file in the invoice folder, for the amount given in USDC. */
    async submitInvoice({ order_id, file, amount_usdc }) {
      const inv = readInvoice(invoiceDir, file);
      const amount = usdcToUnits(amount_usdc);
      try {
        const r = await chain.submitInvoice(order_id, inv.hash, amount);
        return { submitted: true, order_id, invoice_hash: inv.hash, amount: usdc(amount), tx: r.hash };
      } catch (e) {
        return { ...refusal(e), order_id, invoice_hash: inv.hash, amount: usdc(amount) };
      }
    },

    /** Asks the contract to pay. It pays only on Cleared; Held is recorded and pays nothing. */
    async requestPayment({ order_id }) {
      const o = await chain.getOrder(order_id);
      const at = new Date(now()).toISOString();
      const receipt = { order_id, escrow: chain.escrow, agent: chain.me, invoice_hash: o.invoice?.invoice_hash ?? null, at };
      const receiptHash = createHash('sha256').update(JSON.stringify(receipt)).digest('hex');
      try {
        const r = await chain.executePayment(order_id, receiptHash);
        const verdict = Number(r.value) === 1 ? 'Cleared' : 'Held';
        const out = { ...receipt, verdict, amount: usdc(o.amount), tx: r.hash, receipt_hash: receiptHash };
        mkdirSync(receiptsDir, { recursive: true });
        writeFileSync(join(receiptsDir, `order-${order_id}-${r.hash.slice(0, 8)}.json`), JSON.stringify(out, null, 2));
        return out;
      } catch (e) {
        return { ...refusal(e), order_id };
      }
    },
  };
}
