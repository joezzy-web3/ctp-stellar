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
