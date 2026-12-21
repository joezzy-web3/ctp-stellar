// New order, in four steps. Nothing touches the wallet until Review. The draft saves itself.
import { StrKey } from '@stellar/stellar-sdk';
import { contractError, unitsToUsdc, usdcToUnits } from '@ctp/core';
import { CAST } from './people.js';
import { USDC_ICON, esc, short, store } from './util.js';

const KEY = 'ctp.stellar.draft.v1';
export const STEPS = ['Supplier', 'Order lines', 'Who counts', 'Review'];

const inDays = (n) => {
  const d = new Date(Date.now() + n * 86_400_000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export function blankDraft() {
  return { step: 0, supplier: '', lines: [{ item: '', qty: '', price: '' }], deliverTo: '', date: inDays(7), notes: '', receiver: '', approver: '', referee: '', agent: CAST.agent };
}

export const loadDraft = () => ({ ...blankDraft(), ...store.get(KEY, {}) });
export const saveDraft = (d) => store.set(KEY, d);
export const clearDraft = () => store.del(KEY);

/** Fills the demo cast and one line: what "Use example" does, so nothing is a fake placeholder. */
export function example(d, step) {
  if (step === 0) d.supplier = CAST.supplier;
  if (step === 1) {
    d.lines = [{ item: 'Rice, 50 kg bag', qty: '10', price: '1.00' }];
    d.deliverTo = 'Apapa warehouse, Lagos';
  }
  if (step === 2) Object.assign(d, { receiver: CAST.receiver, approver: CAST.approver, referee: CAST.referee, agent: CAST.agent });
}

/** Totals in token units, exact. Bad lines count as zero here; validation names them. */
export function totals(d) {
  let qty = 0n;
  let amount = 0n;
  for (const l of d.lines) {
    try {
      if (!/^\d+$/.test(String(l.qty).trim())) continue;
      const q = BigInt(String(l.qty).trim());
      amount += q * BigInt(usdcToUnits(l.price));
      qty += q;
    } catch {
      /* not a price yet */
    }
  }
  return { qty, amount };
}

/** End of the chosen day, local time, as unix seconds. */
export const deadline = (date) => {
  const [y, m, dd] = String(date).split('-').map(Number);
  return Math.floor(new Date(y, m - 1, dd, 23, 59, 59).getTime() / 1000);
};

const isG = (a) => StrKey.isValidEd25519PublicKey(String(a).trim());

/** Checks a step offline. Returns an error sentence, or null. */
export function checkStep(d, step, admin) {
  if (step === 0) {
    if (!isG(d.supplier)) return 'Enter the supplier’s Stellar address (starts with G).';
    if (admin && d.supplier.trim() === admin) return 'The buyer can’t be its own supplier.';
  }
  if (step === 1) {
    const ok = d.lines.length && d.lines.every((l) => String(l.item).trim() && /^[1-9]\d*$/.test(String(l.qty).trim()) && (() => { try { return BigInt(usdcToUnits(l.price)) > 0n; } catch { return false; } })());
    if (!ok) return 'Each line needs an item, a whole quantity and a USDC price above zero.';
    if (!d.date || deadline(d.date) * 1000 < Date.now()) return 'Pick a date from today on.';
  }
  if (step === 2) {
    if (!isG(d.receiver)) return 'The receiver is required: whoever pays never confirms their own delivery.';
    if (d.approver && !isG(d.approver)) return 'The approver’s address isn’t valid. Leave it empty if you have none.';
    if (!isG(d.referee)) return 'Name a referee for count disputes.';
    if (!isG(d.agent)) return 'The agent’s address isn’t valid.';
    const sup = d.supplier.trim();
    if ([d.receiver, d.approver, d.referee].map((x) => x.trim()).includes(sup)) return 'The supplier can’t count or referee its own delivery.';
    if (admin && [d.receiver, d.approver].map((x) => x.trim()).includes(admin)) return 'Whoever pays never confirms their own delivery. Use a second account.';
    if (d.approver && d.approver.trim() === d.receiver.trim()) return 'Receiver and approver are two different people.';
  }
  return null;
}

/** The arguments create_order takes. */
export function toNewOrder(d) {
  const t = totals(d);
  return {
    supplier: d.supplier.trim(),
    expected_qty: Number(t.qty),
    amount: t.amount.toString(),
    receiver: d.receiver.trim(),
    approver: d.approver.trim() || null,
    invoice_by: deadline(d.date),
    agent: d.agent.trim(),
    referee: d.referee.trim(),
  };
}

/** A plain purchase order to send the supplier. The PO number is the on-chain order id. */
export function purchaseOrder(d, id, tx, escrow) {
  const t = totals(d);
  const lines = d.lines.map((l) => `  ${l.item}  ${l.qty} x ${unitsToUsdc(usdcToUnits(l.price))} = ${unitsToUsdc((BigInt(l.qty) * BigInt(usdcToUnits(l.price))).toString())} USDC`);
  return [
    'PURCHASE ORDER',
    `PO #${id}`,
    '',
    `Escrow (Stellar testnet): ${escrow}`,
    `Supplier: ${d.supplier}`,
    `Deliver to: ${d.deliverTo || '-'}`,
    `Deliver and invoice by: ${d.date}`,
    '',
    'Lines:',
    ...lines,
    '',
    `Units to count: ${t.qty}`,
    `Total ${unitsToUsdc(t.amount.toString())} USDC, locked in escrow (tx ${tx})`,
    d.notes ? `\nNotes: ${d.notes}` : '',
    '',
    'Payment clears only when the invoice, both blind counts, your approval, the amount and the payout hold all pass.',
  ].join('\n');
}

// ---------- rendering ----------

function stepper(step) {
  return `<ol class="steps">${STEPS.map((s, i) => `<li class="${i < step ? 'done' : i === step ? 'on' : ''}"${i === step ? ' aria-current="step"' : ''}>${i < step ? `<button type="button" class="link" data-act="goto" data-step="${i}">${i + 1} ${esc(s)}</button>` : `<span>${i + 1} ${esc(s)}</span>`}</li>`).join('')}</ol>`;
}

const field = (f, label, value, { hint = '', ph = '', mono = true, type = 'text' } = {}) => `
  <label class="fld"><span>${label}</span>
    <input type="${type}" data-f="${f}" value="${esc(value)}" placeholder="${esc(ph)}" ${mono ? 'class="mono" spellcheck="false" autocomplete="off"' : ''}>
    ${hint ? `<small>${hint}</small>` : ''}
  </label>`;

function totalsLine(d) {
  const t = totals(d);
  return `<p class="tot" data-totals><span>Units to count: <b>${t.qty}</b></span><span>Total to lock: <b>${unitsToUsdc(t.amount.toString())}</b> ${USDC_ICON}USDC</span></p>`;
}

function stepSupplier(d) {
  return `${field('supplier', 'Supplier’s Stellar address', d.supplier, { ph: 'G…', hint: 'It must be registered with this escrow, with its own payout account.' })}`;
}

function stepLines(d) {
  const rows = d.lines
    .map(
      (l, i) => `
    <div class="lrow">
      <label class="fld"><span>Item</span><input data-line="${i}" data-k="item" value="${esc(l.item)}" placeholder="What you’re buying"></label>
      <label class="fld"><span>Quantity</span><input data-line="${i}" data-k="qty" value="${esc(l.qty)}" inputmode="numeric" class="num" placeholder="0"></label>
      <label class="fld"><span>Unit price (USDC)</span><input data-line="${i}" data-k="price" value="${esc(l.price)}" inputmode="decimal" class="num" placeholder="0.00"></label>
      ${d.lines.length > 1 ? `<button type="button" class="x" data-act="del-line" data-line="${i}" aria-label="Remove line ${i + 1}">×</button>` : '<span></span>'}
    </div>`,
    )
    .join('');
  return `
    ${rows}
    <button type="button" class="btn line sm" data-act="add-line">+ Add a line</button>
    ${totalsLine(d)}
    ${field('deliverTo', 'Deliver to', d.deliverTo, { mono: false, ph: 'Address or site' })}
    ${field('date', 'Latest date for delivery and invoice', d.date, { mono: false, type: 'date', hint: 'The supplier agrees to it when accepting. If the order isn’t ready by then, you can take the money back.' })}
    ${field('notes', 'Notes for the supplier (optional)', d.notes, { mono: false })}`;
}

function stepPeople(d) {
  return `
    ${field('receiver', 'Receiver · required', d.receiver, { ph: 'G…', hint: 'Counts what arrived. Whoever pays never confirms their own delivery.' })}
    ${field('approver', 'Approver · optional', d.approver, { ph: 'G…', hint: 'A second count from your side. Recommended for companies.' })}
    ${field('referee', 'Referee', d.referee, { ph: 'G…', hint: 'Rules only if the counts disagree. The supplier sees it before accepting.' })}
    ${field('agent', 'Agent', d.agent, { ph: 'G…', hint: 'The one agent that may submit this order’s invoice.' })}
    <p class="aside">The supplier names its own rep when it accepts.</p>`;
}

function dryRun(review) {
  if (!review || review.state === 'checking') return '<p class="dry">Asking the contract to dry-run this order…</p>';
  if (review.state === 'ok') return '<p class="dry ok"><span>✓</span>Dry run passed. The contract would open this order.</p>';
  if (review.state === 'net') return `<p class="dry warn"><span>!</span>Couldn’t reach Stellar for the dry run. ${esc(review.text)}</p>`;
  const e = review.error;
  return `<p class="dry no"><span>×</span>The contract would refuse this: ${esc(e?.words ?? review.text)}${e?.code ? ` <span class="mono">#${e.code}</span>` : ''}</p>`;
}

function stepReview(d, state) {
  const t = totals(d);
  const rows = [
    ['Supplier', short(d.supplier.trim())],
    ['Lines', d.lines.map((l) => `${l.item} × ${l.qty}`).join(', ')],
    ['Units to count', String(t.qty)],
    ['Deliver and invoice by', d.date],
    ['Receiver', short(d.receiver.trim())],
    ['Approver', d.approver.trim() ? short(d.approver.trim()) : 'none'],
    ['Referee', short(d.referee.trim())],
    ['Agent', short(d.agent.trim())],
  ];
  const w = state.wallet;
  const isBuyer = w.address && w.address === state.admin;
  let gate = '';
  if (!w.address) gate = '<p class="aside">Connect the buyer’s Freighter wallet to sign.</p>';
  else if (!w.onTestnet) gate = '<p class="aside warn">Switch Freighter to Testnet first.</p>';
  else if (!isBuyer) gate = `<p class="aside warn">Only the buyer’s wallet (${esc(short(state.admin))}) can lock money in this escrow. Judges: try Judge mode.</p>`;
  const canSign = isBuyer && w.onTestnet && state.review?.state === 'ok' && !state.signing;
  return `
    <div class="sum">
      <div class="lock"><span>Locks in escrow</span><b>${unitsToUsdc(t.amount.toString())} <small>${USDC_ICON}USDC</small></b></div>
      <dl>${rows.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd class="${k === 'Lines' || k === 'Deliver and invoice by' || k === 'Units to count' ? '' : 'mono'}">${esc(v)}</dd></div>`).join('')}</dl>
    </div>
    ${dryRun(state.review)}
    ${gate}
    <div class="acts end">
      <button type="button" class="link" data-act="back">Back</button>
      <button type="button" class="btn pri" data-act="sign" ${canSign ? '' : 'disabled'}>${state.signing ? 'Waiting for Freighter…' : 'Sign and lock'}</button>
    </div>`;
}

function done(state) {
  const r = state.created;
  return `
  <section class="card form">
    <h1>Order #${esc(r.id)} is open</h1>
    <p class="lede">${esc(r.total)} USDC is locked in the escrow. Send the supplier the purchase order.</p>
    <div class="acts">
      <button type="button" class="btn pri" data-act="po">Download purchase order</button>
      <a class="btn line" href="${esc(state.explorer)}/tx/${esc(r.tx)}" target="_blank" rel="noopener">See the transaction ↗</a>
      <a class="btn line" href="#/buyer/orders" data-act="open-order" data-order="${esc(r.id)}">Open the order</a>
      <button type="button" class="link" data-act="new-again">New order</button>
    </div>
  </section>`;
}

export function buyerNew(state) {
  if (state.created) return done(state);
  const d = state.draft;
  const step = d.step;
  const body = [stepSupplier, stepLines, stepPeople][step]?.(d) ?? stepReview(d, state);
  const err = state.formError ? `<p class="ferr" role="alert"><span>!</span>${esc(state.formError)}</p>` : '';
  const nav =
    step < 3
      ? `<div class="acts end">
      ${step > 0 ? '<button type="button" class="link" data-act="back">Back</button>' : ''}
      <button type="button" class="btn pri" data-act="next"${state.checking ? ' disabled' : ''}>${state.checking ? 'Checking…' : 'Next'}</button>
    </div>`
      : '';
  return `
  <section class="card form">
    <div class="form-h"><h1>New order</h1>${step < 3 ? `<button type="button" class="link" data-act="example">Use example</button>` : ''}</div>
    <p class="lede">Your wallet stays shut until the last step. The draft saves itself.</p>
    ${stepper(step)}
    <div class="fields">${body}</div>
    ${err}
    ${nav}
  </section>`;
}

export { contractError };
