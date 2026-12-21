// Recent escrow events, for the activity feed. Stellar RPC keeps events for about 7 days;
import { Buffer } from 'buffer';
// older history lives on-chain in the orders themselves and in stellar.expert.
import { scValToNative } from '@stellar/stellar-sdk';

const WORDS = {
  order_created: 'Order created, USDC locked',
  order_accepted: 'Supplier accepted',
  count_committed: 'Count sealed',
  count_revealed: 'Count unsealed',
  invoice_submitted: 'Agent submitted the invoice',
  invoice_approved: 'Supplier approved the invoice',
  invoice_rejected: 'Invoice rejected',
  decision: 'Payment decision',
  supplier_registered: 'Supplier registered',
  signer_set: 'Signer listed',
  agent_set: 'Agent listed',
};

export function describeEvent(e) {
  const topics = (e.topic ?? []).map((t) => {
    try {
      return scValToNative(t);
    } catch {
      return null;
    }
  });
  let value = null;
  try {
    value = scValToNative(e.value);
  } catch {
    value = null;
  }
  const name = String(topics[0] ?? 'event');
  const data = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  const orderId = data.order_id ?? topics.find((t) => typeof t === 'bigint');
  let words = WORDS[name] ?? name.replace(/_/g, ' ');
  if (name === 'decision') words = Number(data.verdict) === 1 ? 'Cleared and paid' : 'Held, nothing paid';
  return { name, words, order_id: orderId != null ? Number(orderId) : null, tx: e.txHash, at: e.ledgerClosedAt, ledger: e.ledger };
}

/**
 * The newest escrow events the RPC still holds, newest first.
 * RPC nodes keep a limited window of ledgers (often a day or a few), and refuse a start outside
 * it, so the start is clamped to the oldest ledger the node holds. Events come oldest first, so
 * this pages forward and keeps the last `keep`.
 */
export async function recentEvents(server, contractId, { ledgers = 120_000, keep = 30, pageSize = 100, maxPages = 20 } = {}) {
  const latest = await server.getLatestLedger();
  let oldest = 1;
  try {
    const h = await server.getHealth();
    if (h?.oldestLedger) oldest = Number(h.oldestLedger);
  } catch {
    /* older nodes: fall back to the error message below */
  }
  const filters = [{ type: 'contract', contractIds: [contractId] }];
  let startLedger = Math.max(oldest, latest.sequence - ledgers);
  let res;
  try {
    res = await server.getEvents({ startLedger, filters, limit: pageSize });
  } catch (e) {
    // "startLedger must be between the oldest ledger: 123 and the latest ledger: 456"
    const m = String(e?.message ?? e).match(/oldest ledger:?\s*(\d+)/i);
    if (!m) throw e;
    startLedger = Number(m[1]) + 1;
    res = await server.getEvents({ startLedger, filters, limit: pageSize });
  }
  let all = res.events ?? [];
  for (let page = 1; page < maxPages && (res.events ?? []).length === pageSize && res.cursor; page += 1) {
    res = await server.getEvents({ cursor: res.cursor, filters, limit: pageSize });
    all = all.concat(res.events ?? []);
    if (all.length > keep * 4) all = all.slice(-keep * 2);
  }
  return all.slice(-keep).map(describeEvent).reverse();
}
