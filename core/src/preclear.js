// Pre-clear: "if this order were paid right now, would it clear, and if not, what stops it?"
// Read-only, from the contract's own preview. The paid endpoint, the agent and judge mode all
// answer with this, so a pre-clear means the same thing wherever it is bought.
import { checksFor, explainPreview, statusOf } from './codes.js';
import { unitsToUsdc } from './invoice.js';

/** Answers for one order. `invoiceHash` (hex) optionally checks a file against the on-chain one. */
export async function preclear(esc, orderId, { invoiceHash = null } = {}) {
  const o = await esc.getOrder(orderId);
  const p = o.paid || o.refunded ? { verdict: 0, codes: [], paid: o.paid, refunded: o.refunded } : await esc.preview(orderId);
  const ex = explainPreview(p);
  const checks = checksFor(o, p).map((c) => ({ check: c.name, ok: c.ok }));
  const status = statusOf(o, p);
  const answer = {
    escrow: esc.escrow,
    order: orderId,
    title: o.title || null,
    escrowed_usdc: unitsToUsdc(o.amount),
    status,
    would_clear_now: p.verdict === 1,
    verdict: ex.verdict,
    reasons: ex.reasons,
    checks,
    invoice: o.invoice ? { fingerprint: o.invoice.invoice_hash, amount_usdc: unitsToUsdc(o.invoice.amount) } : null,
    checked_at: new Date().toISOString(),
  };
  if (invoiceHash) answer.invoice_matches = Boolean(o.invoice && o.invoice.invoice_hash === String(invoiceHash).toLowerCase());
  answer.summary = o.paid
    ? 'Already paid.'
    : o.refunded
      ? 'Refunded to the buyer.'
      : p.verdict === 1
        ? 'All five checks pass: paying now would clear.'
        : `Held: ${ex.reasons.join('; ') || 'not ready'}.`;
  return answer;
}
