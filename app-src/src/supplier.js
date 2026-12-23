// Supplier pages: accept an order (agree the date, name the rep) and approve the invoice.
import { TESTNET, unitsToUsdc } from '@ctp/core';
import { niceDateTs } from './dates.js';
import { accordion } from './orderlist.js';
import { sendLine } from './sendout.js';
import { CAST } from './people.js';
import { USDC_ICON, esc, short, signButton, signStage } from './util.js';

const note = (state, key) => {
  const n = state.notes[key];
  return n ? `<p class="dry ${n.kind}"><span>${n.kind === 'ok' ? '✓' : n.kind === 'no' ? '×' : '!'}</span>${esc(n.text)}</p>` : '';
};

/** Which orders a supplier page lists: the connected supplier's own, or every supplier's when looking. */
function mine(state, list) {
  const me = state.wallet.address;
  const own = list.filter((o) => o.supplier === me);
  return { own: state.wallet.supplier ? own : list, looking: !state.wallet.supplier };
}

function gate(state, o) {
  const w = state.wallet;
  if (state.token && state.token !== TESTNET.usdc) return { ok: false, why: 'The money in this escrow isn’t Circle USDC. Don’t send goods for it.' };
  if (!w.address) return { ok: false, why: 'Connect the supplier’s wallet to sign.' };
  if (!w.onTestnet) return { ok: false, why: 'Switch your wallet to Testnet first.' };
  if (w.address !== o.supplier) return { ok: false, why: `Only the order’s supplier (${short(o.supplier)}) can sign this.` };
  return { ok: true };
}

const head = (title, sub) => `<header class="top"><h1>${esc(title)}</h1><span class="hint">${esc(sub)}</span></header>`;
const lookingLine = (looking) => (looking ? '<p class="aside">You’re looking without the supplier’s wallet, so every supplier’s orders show. Signing needs the supplier’s wallet.</p>' : '');

export function acceptPage(state) {
  const open = state.orders.filter((o) => !o.accepted && !o.paid && !o.refunded);
  const { own, looking } = mine(state, open);
  if (!own.length) return `${head('To accept', 'Orders waiting for your yes.')}<section class="card empty">Nothing to accept right now.</section>`;
  const render = (o) => {
      const g = gate(state, o);
      const rep = state.inputs[`rep-${o.id}`] ?? '';
      return `
    <section class="rsec act" id="order-${o.id}">
      <div class="rsec-h"><h2>Order #${o.id}${o.title ? ` <span class="h2t">${esc(o.title)}</span>` : ''}</h2><span class="amt-s">${unitsToUsdc(o.amount)} ${USDC_ICON}USDC</span></div>
      <ul class="rw">
        <li><span>Units</span><b>${o.expected_qty}</b></li>
        <li><span>Deliver by</span><b>${esc(niceDateTs(o.invoice_by))}</b></li>
        <li><span>Receiver</span><b class="mono">${esc(short(o.receiver))}</b><em>counts for the buyer</em></li>
        <li><span>Referee</span><b class="mono">${esc(short(o.referee))}</b><em>rules only on a count dispute</em></li>
      </ul>
      <label class="fld"><span>Your rep</span>
        <input id="rep-${o.id}" data-in="rep-${o.id}" class="mono" spellcheck="false" autocomplete="off" placeholder="G… or C…" value="${esc(rep)}">
        <small>Counts for you at the gate. Not the buyer, its counters, the referee or the agent.</small>
        <span class="rep-acts"><button type="button" class="btn line sm" data-act="rep-self" data-order="${o.id}">I’m delivering it myself</button><button type="button" class="btn line sm" data-act="copy-invite">Copy fingerprint invite</button><button type="button" class="link" data-act="rep-example" data-order="${o.id}">Use example rep</button></span>
      </label>
      ${note(state, `accept-${o.id}`)}
      ${g.ok ? '' : `<p class="aside warn">${esc(g.why)}</p>`}
      <div class="acts end">${signButton({ name: `accept-${o.id}`, stage: signStage(state, `accept-${o.id}`), attrs: `data-act="accept" data-order="${o.id}"`, ask: 'Accept and name rep', busy: 'Waiting for your wallet…', done: 'Accepted', ok: g.ok })}</div>
    </section>`;
  };
  const cards = accordion(state, 'accept', own, { render, rowState: (o) => ({ text: `By ${niceDateTs(o.invoice_by)}`, kind: 'hold' }) });
  return `${head('To accept', 'Agree the date and name who counts for you.')}${lookingLine(looking)}${cards}`;
}

export function invoicesPage(state) {
  const withInv = state.orders.filter((o) => o.invoice && !o.refunded);
  const { own, looking } = mine(state, withInv);
  if (!own.length) return `${head('Invoices', 'Approve the invoice the agent submitted.')}<section class="card empty">No invoices yet. The agent submits one after you accept.</section>`;
  const approvedOn = (o) => o.supplier_approval && o.supplier_approval.invoice_hash === o.invoice.invoice_hash && o.supplier_approval.amount === o.invoice.amount;
  const render = (o) => {
      const inv = o.invoice;
      const approved = o.supplier_approval && o.supplier_approval.invoice_hash === inv.invoice_hash && o.supplier_approval.amount === inv.amount;
      const g = gate(state, o);
      const check = state.invCheck[o.id];
      const picker = `<label class="file">${check ? 'Check another file' : 'Check the file you sent'} <input type="file" data-inv-file="${o.id}"></label>`;
      const fileLine = !check
        ? picker
        : check.error
          ? `<p class="dry warn"><span>!</span>${esc(check.error)}</p>${picker}`
          : check.match
            ? `<p class="dry ok"><span>✓</span>${esc(check.name)} matches this invoice’s fingerprint.</p>`
            : `<p class="dry no"><span>×</span>${esc(check.name)} doesn’t match. Don’t approve an invoice you didn’t send.</p>${picker}`;
      const ready = o.preview?.verdict === 1;
      const action = o.paid
        ? `<p class="dry ok"><span>✓</span>Paid.</p>${sendLine(state, o)}`
        : approved && ready
          ? `<p class="dry ok"><span>✓</span>All five checks pass. Don’t wait for the agent: ask the escrow to pay you.</p>
        ${g.ok ? '' : `<p class="aside warn">${esc(g.why)}</p>`}
        <div class="acts end">${signButton({ name: `pay-${o.id}`, stage: signStage(state, `pay-${o.id}`), attrs: `data-act="get-paid" data-order="${o.id}"`, ask: `Get paid now · ${unitsToUsdc(inv.amount)} USDC`, busy: 'Waiting for your wallet…', done: 'Paid', ok: g.ok, cls: 'gold pay-btn' })}</div>`
          : approved
          ? '<p class="dry ok"><span>✓</span>Approved. One of the five checks passes.</p>'
          : `${g.ok ? '' : `<p class="aside warn">${esc(g.why)}</p>`}
        <div class="acts end">${signButton({ name: `approve-${o.id}`, stage: signStage(state, `approve-${o.id}`), attrs: `data-act="approve" data-order="${o.id}"`, ask: `Approve ${unitsToUsdc(inv.amount)} USDC`, busy: 'Waiting for your wallet…', done: 'Approved', ok: g.ok })}</div>`;
      return `
    <section class="rsec act" id="order-${o.id}">
      <div class="rsec-h"><h2>Order #${o.id}${o.title ? ` <span class="h2t">${esc(o.title)}</span>` : ''}</h2><span class="amt-s">${unitsToUsdc(inv.amount)} ${USDC_ICON}USDC</span></div>
      <ul class="rw">
        <li><span>Escrowed</span><b>${unitsToUsdc(o.amount)} USDC</b></li>
        <li><span>Submitted by</span><b class="mono">${esc(short(inv.submitted_by))}</b><em>the agent</em></li>
        <li><span>Fingerprint</span><b class="mono">${esc(inv.invoice_hash.slice(0, 16))}…</b></li>
      </ul>
      ${approved || o.paid ? '' : fileLine}
      ${note(state, `approve-${o.id}`)}
      ${note(state, `pay-${o.id}`)}
      ${action}
    </section>`;
  };
  const rowState = (o) =>
    o.paid ? { text: 'Paid', kind: 'ok' } : !approvedOn(o) ? { text: 'To approve', kind: 'hold' } : o.preview?.verdict === 1 ? { text: 'Get paid', kind: 'ok' } : { text: 'Approved', kind: 'muted' };
  const cards = accordion(state, 'invoices', [...own].reverse(), { render, rowState, yours: (o) => !o.paid && (!approvedOn(o) || o.preview?.verdict === 1) });
  return `${head('Invoices', 'Your approval says: this invoice, this amount.')}${lookingLine(looking)}${cards}`;
}

export { CAST };
