// New order, in four steps. Nothing touches the wallet until Review. The draft saves itself.
import { MAX_TITLE_BYTES, contractError, titleBytes, unitsToUsdc, usdcToUnits } from '@ctp/core';
import { CAST } from './people.js';
import { ICONS } from './icons.js';
import { blindTitle, USDC_ICON, esc, isCounter, isG, short, store } from './util.js';

const KEY = 'ctp.stellar.draft.v1';
export const STEPS = ['Supplier', 'Order lines', 'Who counts', 'Review'];

const inDays = (n) => {
  const d = new Date(Date.now() + n * 86_400_000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export function blankDraft() {
  return { step: 0, title: '', titleEdited: false, supplier: '', lines: [{ item: '', qty: '', price: '' }], deliverTo: '', date: inDays(7), notes: '', receiver: '', approver: '', referee: '', agent: CAST.agent };
}

export const loadDraft = () => ({ ...blankDraft(), ...store.get(KEY, {}) });
export const saveDraft = (d) => store.set(KEY, d);
export const clearDraft = () => store.del(KEY);

/** Fills the demo cast and one line: what "Use example" does, so nothing is a fake placeholder. */
export function example(d, step) {
  if (step === 0) d.supplier = CAST.supplier;
  if (step === 1) {
    d.lines = [{ item: 'Rice, 50 kg bag', qty: '10', price: '1.00' }];
    d.titleEdited = false;
    d.deliverTo = 'Apapa warehouse, Lagos';
  }
  if (step === 2) Object.assign(d, { receiver: CAST.receiver, approver: CAST.approver, referee: CAST.referee, agent: CAST.agent });
}

/** Cuts text to at most `max` UTF-8 bytes, ending in "…" when cut, never splitting a character. */
export const clip = (t, max) => {
  if (titleBytes(t) <= max) return t;
  let out = '';
  for (const ch of t) {
    if (titleBytes(`${out}${ch}…`) > max) break;
    out += ch;
  }
  return `${out.replace(/[\s,]+$/, '')}…`;
};

/** A title made from the items ("Rice, 50 kg bag, Beans"), never the quantities: the counters read it. */
export const autoTitle = (d) =>
  clip(
    d.lines
      .map((l) => String(l.item).trim())
      .filter(Boolean)
      .join(', '),
    MAX_TITLE_BYTES,
  );
export const titleOf = (d) => (d.titleEdited ? String(d.title ?? '').trim() : autoTitle(d));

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
    if (blindTitle(titleOf(d)) !== titleOf(d)) return 'Leave the quantity out of the title: the people counting the delivery can read it.';
    const tb = titleBytes(titleOf(d));
    if (tb === 0) return 'Give the order a title: what it’s for.';
    if (tb > MAX_TITLE_BYTES) return `Keep the title to ${MAX_TITLE_BYTES} bytes (it’s ${tb}).`;
  }
  if (step === 2) {
    if (!isCounter(d.receiver)) return 'The receiver is required: whoever pays never confirms their own delivery.';
    if (d.approver && !isCounter(d.approver)) return 'The approver’s address isn’t valid. Leave it empty if you have none.';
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
    title: titleOf(d),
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
    `Title: ${titleOf(d)}`,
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
    ${field('title', 'Order title', titleOf(d), { mono: false, ph: 'What the order is for', hint: `Everyone named on the order sees it; the counters still never see the quantity. Up to ${MAX_TITLE_BYTES} bytes.` })}
    ${field('deliverTo', 'Deliver to', d.deliverTo, { mono: false, ph: 'Address or site' })}
    ${field('date', 'Latest date for delivery and invoice', d.date, { mono: false, type: 'date', hint: 'The supplier agrees to it when accepting. If the order isn’t ready by then, you can take the money back.' })}
    ${field('notes', 'Notes for the supplier (optional)', d.notes, { mono: false })}`;
}

function stepPeople(d) {
  return `
    ${field('receiver', 'Receiver · required', d.receiver, { ph: 'G… or C…', hint: 'Counts what arrived. Whoever pays never confirms their own delivery.' })}
    <span class="rep-acts"><button type="button" class="btn line sm" data-act="copy-invite">Copy fingerprint invite</button><span class="hint">They count from their phone, no wallet.</span></span>
    ${field('approver', 'Approver · optional', d.approver, { ph: 'G… or C…', hint: 'A second count from your side. Recommended for companies.' })}
    ${field('referee', 'Referee', d.referee, { ph: 'G…', hint: 'Rules only if the counts disagree. The supplier sees it before accepting.' })}
    ${field('agent', 'Agent', d.agent, { ph: 'G…', hint: 'The one agent that may submit this order’s invoice.' })}
    <p class="aside">The supplier names its own rep when it accepts.</p>`;
}

function dryRun(review) {
  if (!review || review.state === 'checking') return '<p class="dry">Asking the contract to dry-run it…</p>';
  if (review.state === 'ok') return '<p class="dry ok"><span>✓</span>Dry run passed. The contract would open it.</p>';
  if (review.state === 'net') return '<p class="dry warn"><span>!</span>Couldn’t reach Stellar for the dry run.</p>';
  const e = review.error;
  return `<p class="dry no"><span>×</span>The contract would refuse: ${esc(e?.words ?? review.text)}${e?.code ? ` <span class="mono">#${e.code}</span>` : ''}</p>`;
}

export const niceDate = (date) => {
  const [y, m, d] = String(date).split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
};

const sec = (title, step, body) => `
  <section class="rsec">
    <div class="rsec-h"><h2>${esc(title)}</h2><button type="button" class="link edit" data-act="goto" data-step="${step}">${ICONS.edit}Edit</button></div>
    ${body}
  </section>`;

const who = (label, a, extra = '') => `<li><span>${esc(label)}</span><b class="mono">${a ? esc(short(a.trim())) : 'none'}</b>${extra}</li>`;

function stepReview(d, state) {
  const t = totals(d);
  const total = unitsToUsdc(t.amount.toString());
  const lines = d.lines
    .map((l) => {
      let sub = '';
      try {
        sub = unitsToUsdc((BigInt(l.qty) * BigInt(usdcToUnits(l.price))).toString());
      } catch {
        /* checked earlier */
      }
      return `<li><span>${esc(l.item)} × ${esc(l.qty)}</span><b class="num">${sub} USDC</b></li>`;
    })
    .join('');
  const w = state.wallet;
  const isBuyer = w.address && w.address === state.admin;
  let gate = '';
  if (!w.address) gate = 'Connect the buyer’s wallet to sign.';
  else if (!w.onTestnet) gate = 'Switch your wallet to Testnet first.';
  else if (!isBuyer) gate = `Only the buyer’s wallet (${short(state.admin)}) can lock money here. Judges: try Judge mode.`;
  const canSign = isBuyer && w.onTestnet && state.review?.state === 'ok' && !state.signing;
  const next = state.nextId ? `Order <b>#${state.nextId}</b> locks in escrow` : 'This order locks in escrow';
  const signBtn = !w.address
    ? '<button type="button" class="btn gold" data-act="connect">Connect wallet</button>'
    : `<button type="button" class="btn gold" data-act="sign" ${canSign ? '' : 'disabled'}>${state.signing ? 'Waiting for your wallet…' : 'Sign and lock'}</button>`;
  return `
  <div class="review">
    <div class="rcol">
      ${sec('Supplier', 0, `<p class="mono big">${esc(short(d.supplier.trim()))}</p><p class="mute">Registered on this escrow</p>`)}
      ${sec('Order lines', 1, `${d.titleEdited ? `<p class="rtitle">${esc(titleOf(d))}</p>` : ''}<ul class="rl">${lines}</ul><p class="mute">Deliver to ${esc(d.deliverTo || '—')}</p><p>Latest date for delivery and invoice: <b>${esc(niceDate(d.date))}</b></p>`)}
      ${sec('Who counts', 2, `<ul class="rw">${who('Receiver', d.receiver)}${who('Approver', d.approver)}${who('Referee', d.referee)}${who('Agent', d.agent, '<em>submits the invoice</em>')}</ul>`)}
    </div>
    <aside class="lockp">
      <p class="lk">${next}</p>
      <p class="amt">${total} <small>${USDC_ICON}USDC</small></p>
      <p class="lx">Paid to the supplier only when both counts match, the supplier approves this amount and its payout hold has passed.</p>
      ${dryRun(state.review)}
      ${gate ? `<p class="gate">${esc(gate)}</p>` : ''}
      ${signBtn}
      <button type="button" class="btn ghostl" data-act="po-draft">${ICONS.download}Download purchase order</button>
      <details class="wsign"><summary>What your wallet will sign</summary>
        <ul>
          <li>One call: <span class="mono">create_order</span> on escrow <span class="mono">${esc(short(state.escrow))}</span></li>
          <li>Moves ${total} USDC from the buyer to the escrow</li>
          <li>Stellar testnet, network fee under 0.01 XLM</li>
        </ul>
      </details>
    </aside>
  </div>
  <div class="acts"><button type="button" class="link" data-act="back">Back</button></div>`;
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
  const err = state.formError ? `<p class="ferr" role="alert"><span>!</span>${esc(state.formError)}</p>${state.toList ? `<div class="acts"><button type="button" class="btn line sm" data-act="list-counter" ${state.busy === 'list' ? 'disabled' : ''}>${state.busy === 'list' ? 'Waiting for your wallet…' : `List as ${state.toList.role === 1 ? 'receiver' : 'approver'}`}</button></div>` : ''}` : '';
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
