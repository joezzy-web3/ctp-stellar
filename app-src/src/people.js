// The demo cast on the testnet escrow (see DEPLOYMENT.md). Suggestions only: every role is
// checked live against the contract before anything is signed.
import { ROLE } from '@ctp/core';
import { esc } from './util.js';

export const CAST = {
  buyer: 'GCU4VNU24LMRQO3W6FWTS7UDGPE2CV3LGJBEKHSWNGV5T6I6QBTE7G5E',
  supplier: 'GDOZXEEIFQWJU3XXJBMH2IYCTC5IKHXSHG5FOWDN3VNUS77B4EYORAJ3',
  receiver: 'GCDPDOIVRQYCABUZHWRQXKBVED5JQAGFFRW3Y32HQP637VPJB46R56PE',
  approver: 'GBTBFVVDS4GJJO2N4SMPVWRPAIE3IHCF2O3TSPZGLFDSFLOZOODXMFV6',
  rep: 'GD4ZH3A774JP4BF35GA5PLJEW5JCSLSNQ3O5M7SWFA77REQ7MT3M3DAS',
  referee: 'GCMBSU565DYDEJL7KCUF2IZVNUMCC6TWAY6L2KBDKBVRJWLCSLJOVVFH',
  agent: 'GBNUU46I3YBU2APXW7NRUINKG7VED2XOJDD7GUH7XCVY3X6TQADFLOYH',
};

export const PEOPLE = [
  ['Buyer', 'buyer', 'Locks the money. The escrow admin.'],
  ['Supplier', 'supplier', 'Delivers, invoices, approves its invoice.'],
  ['Receiver', 'receiver', 'Counts what arrived, blind.'],
  ['Approver', 'approver', 'Second buyer-side count. Optional.'],
  ['Supplier rep', 'rep', 'Counts for the supplier. Named by the supplier.'],
  ['Referee', 'referee', 'Rules only if the counts disagree.'],
  ['Agent', 'agent', 'Submits invoices and asks to pay. Can’t overrule.'],
];


/** The People page: the cast, each role read live from the contract. */
export function peoplePage(state) {
  const live = state.people ?? {};
  const rows = PEOPLE.map(([name, key, what]) => {
    const a = CAST[key];
    const l = live[key];
    const status = l == null ? '<span class="hint">checking…</span>' : `<span class="st ${l.ok ? 'quiet' : 'hold'}">${esc(l.text)}</span>`;
    return `<div class="prow"><div><b>${esc(name)}</b><span class="hint">${esc(what)}</span></div><a class="mono" href="${esc(state.explorer)}/account/${esc(a)}" target="_blank" rel="noopener">${esc(a.slice(0, 6))}…${esc(a.slice(-6))}</a>${status}</div>`;
  }).join('');
  return `
  <header class="top"><h1>People</h1><span class="hint">Who does what on this escrow. Roles are read from the contract.</span></header>
  <section class="card plist">${rows}</section>`;
}

/** Reads each cast member's standing from the contract. */
export async function readPeople(esc_, admin) {
  const out = {};
  const role = (a) => esc_.signerRole(a).catch(() => undefined);
  out.buyer = { ok: admin === CAST.buyer, text: admin === CAST.buyer ? 'Escrow admin' : 'Not the admin' };
  const sup = await esc_.supplier(CAST.supplier).catch(() => undefined);
  out.supplier = { ok: Boolean(sup), text: sup ? 'Registered' : 'Not registered' };
  for (const k of ['receiver', 'approver', 'rep']) {
    const r = await role(CAST[k]);
    out[k] = { ok: r != null, text: r != null ? ROLE[r] : 'No role' };
  }
  const listed = await esc_.isAgent(CAST.agent).catch(() => false);
  out.agent = { ok: listed, text: listed ? 'Listed' : 'Not listed' };
  out.referee = { ok: true, text: 'Named per order' };
  return out;
}
