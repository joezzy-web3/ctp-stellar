// "Send to another chain": a paid supplier moves its own USDC on, over Circle's CCTP.
// Three screens: where to, the preview (nothing is signed before it), and following the transfer.
import { CHAINS, QUOTE_TTL_MS, checkDestination, show, toUnits } from '@ctp/core';
import { esc, short, store } from './util.js';

const key = (escrow, id) => `ctp.stellar.sendout.v1.${escrow}.${id}`;
export const sentRecord = (escrow, id) => store.get(key(escrow, id));
export const saveSent = (escrow, id, r) => (r ? store.set(key(escrow, id), r) : store.del(key(escrow, id)));

/** Transfers finished before the latest one, newest first: their links stay after "Send more". */
const pastKey = (escrow, id) => `${key(escrow, id)}.past`;
export const pastSends = (escrow, id) => store.get(pastKey(escrow, id), []);
export function archiveSent(escrow, id) {
  const r = sentRecord(escrow, id);
  if (r?.destTx) store.set(pastKey(escrow, id), [r, ...pastSends(escrow, id)].slice(0, 20));
  saveSent(escrow, id, null);
}

// Each project's own logo file, unchanged.
const logo = (chain) => `<img class="clogo" src="/assets/chains/${chain}.svg" alt="" width="20" height="20">`;

/** The line on a paid order: only for the wallet that was paid. */
export function sendLine(state, o) {
  const w = state.wallet;
  if (!o.paid || !w.address || o.supplier !== w.address) return '';
  const r = sentRecord(state.escrow, o.id);
  if (r) return `<div class="acts end"><button type="button" class="btn line" data-act="send-open" data-order="${o.id}">${r.destTx ? `Sent to ${esc(CHAINS[r.chain].name)} · see it` : `On its way to ${esc(CHAINS[r.chain].name)} · follow it`}</button></div>`;
  if (w.supplier && w.supplier.payout !== w.address) return `<p class="aside">Payouts go to ${esc(short(w.supplier.payout))}, so sending them on is up to that wallet.</p>`;
  return `<div class="acts end"><button type="button" class="btn line" data-act="send-open" data-order="${o.id}">Send to another chain</button></div>`;
}

/** What the form says right now: { units, dest, why } with `why` naming the first thing to fix. */
export function readForm(state) {
  const dest = checkDestination(state.inputs['send-to']);
  let units = null;
  let why = null;
  try {
    units = toUnits(state.inputs['send-amount']);
    if (units <= 0n) why = 'Enter an amount above zero.';
    else if (state.send.balance != null && units > state.send.balance) why = `This wallet holds ${show(state.send.balance)} USDC.`;
  } catch (e) {
    why = e.message;
  }
  return { units, dest, why, ok: Boolean(CHAINS[state.send.chain]) && !why && dest.ok };
}

const line = (kind, text) => (text ? `<p class="so-msg ${kind}">${esc(text)}</p>` : '');
export function formHints(state) {
  const f = readForm(state);
  const typed = String(state.inputs['send-to'] ?? '').trim();
  return {
    amount: line('no', f.why),
    to: !typed ? '' : !f.dest.ok ? line('no', f.dest.why) : f.dest.warn ? line('warn', f.dest.warn) : line('ok', '✓ Address check passes'),
    ok: f.ok,
  };
}

export const secondsLeft = (q, now = Date.now()) => Math.max(0, Math.ceil((q.at + QUOTE_TTL_MS - now) / 1000));
export const lastFourMatch = (state) => String(state.inputs['send-last4'] ?? '').trim().toLowerCase() === state.send.to.slice(-4).toLowerCase();

const top = '<header class="top"><h1>Send to another chain</h1><span class="hint">Your USDC, over Circle’s bridge.</span></header>';

export function sendPage(state) {
  const s = state.send;
  const o = s && state.orders.find((x) => x.id === s.order);
  if (!o) return `${top}<section class="card empty">Open a paid order in <a href="#/supplier/invoices">Invoices</a> to send it on.</section>`;
  const r = sentRecord(state.escrow, o.id);
  if (r) return top + following(state, o, r);
  if (state.wallet.address !== o.supplier) return `${top}<section class="card empty">Connect the wallet that was paid for order #${o.id}.</section>`;
  return top + (s.quote ? preview(state, s) : form(state, o, s));
}

function form(state, o, s) {
  const h = formHints(state);
  const nets = Object.entries(CHAINS)
    .map(([k, c]) => `<button type="button" class="net${k === s.chain ? ' on' : ''}" aria-pressed="${k === s.chain}" data-act="send-chain" data-chain="${k}">${logo(k)}${esc(c.name)}</button>`)
    .join('');
  const c = CHAINS[s.chain];
  return `<section id="order-${o.id}" class="rsec act so">
    <div class="rsec-h"><h2>Where to?</h2><span class="hint">Order #${o.id} · you hold ${s.balance == null ? '…' : esc(show(s.balance))} USDC</span></div>
    <div class="nets">${nets}</div>
    <label class="fld"><span>Amount, USDC</span><input id="send-amount" data-in="send-amount" class="num" inputmode="decimal" autocomplete="off" value="${esc(state.inputs['send-amount'] ?? '')}"></label>
    <div data-hint="amount">${h.amount}</div>
    <label class="fld"><span>Your address on ${c ? esc(c.name) : 'that chain'}</span><input id="send-to" data-in="send-to" class="mono" spellcheck="false" autocomplete="off" autocapitalize="off" placeholder="0x…" value="${esc(state.inputs['send-to'] ?? '')}"><small>${c ? `Test network: ${esc(c.network)}` : 'Pick a chain first.'}</small></label>
    <div data-hint="to">${h.to}</div>
    ${line('no', s.error)}
    <div class="acts end"><button type="button" class="btn pri" data-act="send-preview" data-need="form" ${h.ok && !s.busy ? '' : 'disabled'}>${s.busy ? 'Getting the price…' : 'Preview'}</button></div>
  </section>${past(state, o)}`;
}

function preview(state, s) {
  const q = s.quote;
  const c = CHAINS[q.chain];
  const left = secondsLeft(q);
  const mid = s.to.slice(6, -4);
  const words = { approve: 'Signature 1 of 2…', burn: 'Last signature…', quote: 'Getting the price…' };
  const go = left || s.busy
    ? `<button type="button" class="btn pri" data-act="send-go" data-need="last4" ${lastFourMatch(state) && !s.busy ? '' : 'disabled'}>${words[s.busy] ?? `Send ${esc(show(q.amount))} USDC`}</button>`
    : '<button type="button" class="btn pri" data-act="send-preview">Get a new price</button>';
  return `<section class="rsec act so">
    <div class="rsec-h"><h2>Check before you send</h2><span class="hint">Nothing has moved yet</span></div>
    <div class="so-big"><small>${logo(q.chain)}Arrives on ${esc(c.name)}</small><b>${esc(show(q.receives))} <i>USDC</i></b><p>${esc(show(q.amount))} sent − ${esc(show(q.fee))} Circle fee</p></div>
    <p class="so-adr"><b>${esc(s.to.slice(0, 6))}</b>${esc(mid)}<b>${esc(s.to.slice(-4))}</b></p>
    ${line('warn', checkDestination(s.to).warn)}
    <ul class="rw"><li><span>Network</span><b class="so-net">${logo(q.chain)}${esc(c.network)}</b></li><li><span>Price held</span><b data-ttl>${left ? `${left} s` : 'expired'}</b></li><li><span>Signatures</span><b>2, in your wallet</b></li></ul>
    <p class="dry warn"><span>!</span>This can’t be undone. Only send to a wallet you control.</p>
    <label class="so-l4"><span>Type the last 4 characters of the address</span><input id="send-last4" data-in="send-last4" class="mono" maxlength="4" autocomplete="off" autocapitalize="off" spellcheck="false" value="${esc(state.inputs['send-last4'] ?? '')}"></label>
    ${line('no', s.error)}
    <div class="acts end"><button type="button" class="btn line" data-act="send-back" ${s.busy ? 'disabled' : ''}>Back</button>${go}</div>
  </section>`;
}

function following(state, o, r) {
  const c = CHAINS[r.chain];
  const stellar = (tx) => (tx ? `<a href="${esc(state.explorer)}/tx/${esc(tx)}" target="_blank" rel="noopener">Stellar ↗</a>` : '');
  const on = r.state === 'delivering' || r.destTx;
  const row = (done, text, link = '') => `<li class="${done ? 'ok' : ''}"><i>${done ? '✓' : ''}</i><span>${text}</span>${link}</li>`;
  return `<section id="order-${o.id}" class="rsec act so">
    <div class="rsec-h"><h2 class="so-net">${logo(r.chain)}${r.destTx ? `Arrived on ${esc(c.name)}` : `On its way to ${esc(c.name)}`}</h2><span class="hint">Order #${o.id}</span></div>
    <ul class="so-steps" aria-live="polite">
      ${row(true, `${esc(show(r.amount))} USDC left Stellar`, stellar(r.burnTx))}
      ${row(on, on ? 'Circle confirmed it' : 'Waiting for Circle to confirm')}
      ${row(Boolean(r.destTx), r.destTx ? `<b>${esc(show(r.receives))} USDC arrived</b>` : `${esc(show(r.receives))} USDC to deliver`, r.destTx ? `<a href="${esc(c.explorer)}/tx/${esc(r.destTx)}" target="_blank" rel="noopener">${esc(c.name)} ↗</a>` : '')}
    </ul>
    <p class="so-adr">${esc(r.to)}</p>
    ${r.state === 'failed' ? line('no', 'Circle couldn’t deliver it. The money isn’t lost: anyone can finish the delivery with the Stellar transaction above.') : r.destTx ? '' : '<p class="aside">You can close this page; it keeps going.</p>'}
    <div class="acts end">${r.destTx ? `<button type="button" class="btn line" data-act="send-more" data-order="${o.id}">Send more</button>` : ''}<a class="btn line" href="#/supplier/invoices">Done</a></div>
  </section>${past(state, o)}`;
}

function past(state, o) {
  const list = pastSends(state.escrow, o.id).filter((r) => CHAINS[r.chain]);
  if (!list.length) return '';
  const rows = list
    .map((r) => `<li><span class="so-net">${logo(r.chain)}${esc(show(r.receives))} to ${esc(CHAINS[r.chain].name)}</span><span><a href="${esc(state.explorer)}/tx/${esc(r.burnTx)}" target="_blank" rel="noopener">Stellar ↗</a> <a href="${esc(CHAINS[r.chain].explorer)}/tx/${esc(r.destTx)}" target="_blank" rel="noopener">${esc(CHAINS[r.chain].name)} ↗</a></span></li>`)
    .join('');
  return `<section class="rsec act so"><div class="rsec-h"><h2>Earlier sends</h2><span class="hint">In this browser</span></div><ul class="so-past">${rows}</ul></section>`;
}
