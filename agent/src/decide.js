// What the loop does next with one order. Pure, so it is tested without a network.

export function nextStep(order, me) {
  if (order.agent !== me) return { step: 'skip', why: 'another agent handles this order' };
  if (order.paid) return { step: 'done', why: 'paid' };
  if (order.refunded) return { step: 'done', why: 'refunded' };
  if (!order.accepted) return { step: 'wait', why: 'supplier has not accepted the order' };
  if (!order.invoice) return { step: 'invoice', why: 'accepted and not invoiced yet' };
  if (order.invoice.submitted_by !== me) return { step: 'wait', why: 'invoiced by someone else; the supplier pays itself out' };
  return { step: 'check', why: 'invoiced; checking whether it clears' };
}
