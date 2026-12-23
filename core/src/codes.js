// Plain words for the contract's verdicts, hold codes and errors.

export const VERDICT = { 1: 'Cleared', 2: 'Held' };

export const CODES = {
  1: 'no invoice has been submitted',
  2: 'the two gate counts are not both unsealed yet',
  3: 'a count does not match the ordered quantity',
  4: 'the invoice amount is not the escrowed amount',
  5: 'the supplier has not approved this exact invoice for this exact amount',
  6: "the supplier's payout account changed too recently (cool-off hold)",
  7: 'the named approver has not counted and the hold since the gate counts has not passed',
};

export const ERRORS = {
  1: 'NotAdmin', 2: 'NotSupplier', 3: 'NotAgent', 4: 'UnknownOrder', 5: 'UnknownSupplier',
  6: 'SupplierExists', 7: 'OrderClosed', 8: 'ZeroAmount', 9: 'BadHold', 10: 'BadOrderSigners',
  11: 'NotOrderSigner', 12: 'AlreadyCommitted', 13: 'NoInvoice', 14: 'NotCommitted',
  15: 'AlreadyRevealed', 16: 'WaitingForSecondRole', 17: 'RevealDoesNotMatchCommit',
  18: 'InvoiceExists', 19: 'PastDeadline', 20: 'BadDate', 21: 'AlreadyAccepted',
  22: 'OrderNotAccepted', 23: 'RefundLocked', 24: 'InvoiceApprovedBySupplier',
  25: 'RecountNotNeeded', 26: 'NoRecountsLeft', 27: 'NotPendingAdmin', 28: 'NotOrderParty',
  29: 'DateChanged', 30: 'ZeroQuantity', 31: 'BadReferee', 32: 'BadRep', 33: 'NotReferee',
  34: 'NoDispute', 35: 'NotOrderAgent', 36: 'DeliveryNotConfirmed', 37: 'NotFullAmount',
  38: 'BackstopNotYet', 39: 'AgentIsSupplier', 40: 'BuyerIsSupplier', 41: 'AgentNotListed',
  42: 'BadAmount',
  43: 'BadTitle',
  44: 'CountsStillSealed',
  45: 'RefereeNotAgreed',
  46: 'BadPayout',
};

const ERROR_WORDS = {
  InvoiceExists: 'this order already has an invoice; a second one is refused',
  NotOrderAgent: 'only the agent named on this order can invoice it',
  NotAgent: 'this account is not a listed agent of the escrow',
  OrderClosed: 'the order is already paid or refunded',
  OrderNotAccepted: 'the supplier has not accepted the order yet',
  PastDeadline: "the order's invoice date has passed",
  NoInvoice: 'there is no invoice to pay',
  BadAmount: 'the amount must be above zero',
  AgentNotListed: 'the agent that submitted this invoice is no longer listed',
  BadTitle: 'an order needs a title of 1 to 64 bytes',
  CountsStillSealed: 'the referee rules only once both counts are unsealed, or after the agreed date',
  RefereeNotAgreed: 'the buyer changed the referee; reload the order and check the new one before accepting',
  DateChanged: 'the buyer changed the date; reload the order and check the new one before accepting',
  BadDate: 'the date must be in the future, and at most a year ahead',
  BadPayout: 'the escrow can’t be its own payout account',
  RefundLocked: 'the supplier accepted, so the money stays locked until the date passes or the referee rules',
  RevealDoesNotMatchCommit: 'the unsealed number does not match the sealed fingerprint',
  NotSupplier: 'only the order’s supplier can do this',
  AlreadyRevealed: 'this count is already unsealed',
  WaitingForSecondRole: 'nobody unseals until both gate counters have sealed',
  BadRep: 'the rep must be on the supplier’s side',
};

export function explainPreview(p) {
  const verdict = VERDICT[p.verdict] ?? `verdict ${p.verdict}`;
  const reasons = (p.codes ?? []).map((c) => CODES[c] ?? `code ${c}`);
  return { verdict, reasons, paid: p.paid, refunded: p.refunded };
}

/** Finds "Error(Contract, #N)" in an error message and names it. */
export function contractError(err) {
  const m = String(err?.message ?? err).match(/Error\(Contract, #(\d+)\)/);
  if (!m) return null;
  const n = Number(m[1]);
  // The token has error numbers of its own, and its #10 (not enough balance) is not our #10:
  // createOrder checks the balance and marks the error.
  if (n === 10 && /balance/i.test(String(err?.message ?? err))) return { code: n, name: 'NotEnoughBalance', words: 'the account doesn’t hold enough USDC' };
  const name = ERRORS[n] ?? `Error${n}`;
  return { code: n, name, words: ERROR_WORDS[name] ?? name };
}

/** The five checks the contract runs, in order, and which hold codes belong to each. */
export const CHECKS = [
  { key: 'invoice', name: 'Invoice', codes: [1] },
  { key: 'count', name: 'Blind count', codes: [2, 3, 7] },
  { key: 'approval', name: 'Supplier approval', codes: [5] },
  { key: 'amount', name: 'Amount', codes: [4] },
  { key: 'hold', name: 'Payout hold', codes: [6] },
];

/** Which of the five checks pass, from an order and its preview. A paid order passed them all. */
export function checksFor(order, preview) {
  if (order.paid) return CHECKS.map((c) => ({ ...c, ok: true }));
  // No answer from the contract means we don't know: never show an unverified check as passed.
  if (!preview && !order.refunded) return CHECKS.map((c) => ({ ...c, ok: false, unknown: true }));
  const failing = new Set(preview?.codes ?? []);
  // Approval and amount are about an invoice: with none yet, they have not passed, whatever
  // the contract lists first (it names the missing invoice, code 1).
  const inv = order.invoice;
  const approved = Boolean(inv && order.supplier_approval && order.supplier_approval.invoice_hash === inv.invoice_hash && order.supplier_approval.amount === inv.amount);
  return CHECKS.map((c) => {
    let ok = !c.codes.some((x) => failing.has(x));
    if (c.key === 'approval') ok = ok && approved;
    if (c.key === 'amount') ok = ok && Boolean(inv);
    return { ...c, ok };
  });
}

/** One word for where an order stands. */
export function statusOf(order, preview) {
  if (order.paid) return 'Paid';
  if (order.refunded) return 'Refunded';
  if (!order.accepted) return 'Proposed';
  if (preview?.verdict === 1) return 'Ready to pay';
  if (!order.invoice) return order.counts_revealed >= 2 ? 'Needs invoice' : 'Accepted';
  return 'Held';
}

/**
 * The contract's own rule for a dispute: the supplier's rep has counted, and the counts don't
 * confirm the delivery. Null when there is none; `ready` says whether the referee may rule now:
 * once both gate counts are unsealed, or once the agreed date has passed. `now` in seconds.
 */
export function disputeOf(o, now = Date.now() / 1000) {
  if (!o.rep_sealed || o.ruled_delivered || o.paid || o.refunded) return null;
  const qty = (role) => o.reveals.find((r) => r.role === role)?.qty;
  const [receiver, approver, rep] = [qty(1), qty(2), qty(3)];
  if (receiver === o.expected_qty && rep === o.expected_qty && (approver ?? o.expected_qty) === o.expected_qty) return null;
  return { ready: (receiver !== undefined && rep !== undefined) || now > o.invoice_by };
}
