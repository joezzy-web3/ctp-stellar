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

export async function recentEvents(server, contractId, { ledgers = 100_000, limit = 50 } = {}) {
  const latest = await server.getLatestLedger();
  const startLedger = Math.max(1, latest.sequence - ledgers);
  const res = await server.getEvents({ startLedger, filters: [{ type: 'contract', contractIds: [contractId] }], limit });
  return (res.events ?? []).map(describeEvent).reverse();
}
