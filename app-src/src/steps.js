// Where an order stands and whose move it is, so a click can take you straight there.
const approvedNow = (o) => o.invoice && o.supplier_approval && o.supplier_approval.invoice_hash === o.invoice.invoice_hash && o.supplier_approval.amount === o.invoice.amount;

/** { who, href, label } for the next move on an open order, or null when it's paid or refunded. */
export function nextStep(o) {
  if (o.paid || o.refunded) return null;
  if (!o.accepted) return { who: 'supplier', href: '#/supplier/accept', label: 'Supplier accepts' };
  const counted = o.reveals.some((r) => r.signer === o.receiver) && o.reveals.some((r) => r.signer === o.rep);
  if (!counted) return { who: 'signer', href: '#/signer/counts', label: o.commits.length >= 2 ? 'Counters unseal' : 'Counters seal their counts' };
  if (!o.invoice) return { who: 'agent', href: '#/agent', label: 'Agent submits the invoice' };
  if (!approvedNow(o)) return { who: 'supplier', href: '#/supplier/invoices', label: 'Supplier approves the invoice' };
  return { who: 'agent', href: '#/agent', label: 'Agent asks the contract to pay' };
}

/** Who acts next, in a few words, from where the order stands. */
export function waitingOn(o) {
  if (o.paid) return { text: 'Paid', kind: 'ok' };
  if (o.refunded) return { text: 'Refunded', kind: 'muted' };
  const s = nextStep(o);
  const words = {
    'Supplier accepts': 'Waiting for the supplier to accept',
    'Counters seal their counts': 'Waiting for the blind counts',
    'Counters unseal': 'Waiting for the counts to be unsealed',
    'Agent submits the invoice': 'Waiting for the agent’s invoice',
    'Supplier approves the invoice': 'Waiting for the supplier’s approval',
    'Agent asks the contract to pay': 'Ready to pay',
  };
  return { text: words[s.label] ?? s.label, kind: s.label === 'Agent asks the contract to pay' ? 'ok' : 'hold', who: s.who };
}
