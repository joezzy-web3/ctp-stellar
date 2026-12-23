// The referee's page: the orders it may rule on now, and the two rulings the contract knows.
import { TESTNET, disputeOf, unitsToUsdc } from '@ctp/core';
import { niceDateTs } from './dates.js';
import { accordion } from './orderlist.js';
import { USDC_ICON, esc, short, signButton, signStage } from './util.js';

const countOf = (o, role) => {
  const r = o.reveals.find((x) => x.role === role);
  if (r) return `<b>${r.qty}</b>`;
  return `<b>—</b><em>${o.commits.some((c) => c.role === role) ? 'sealed, never unsealed' : 'never counted'}</em>`;
};

export function disputesPage(state, now = Date.now() / 1000) {
  const me = state.wallet.address;
  const all = state.orders.filter((o) => disputeOf(o, now));
  const named = me ? all.filter((o) => o.referee === me) : [];
  const own = named.length ? named : all;
  const head = '<header class="top"><h1>Disputes</h1><span class="hint">Orders whose counts don’t confirm the delivery.</span></header>';
  if (!own.length) return `${head}<section class="card empty">No disputes right now.</section>`;
  const render = (o) => {
    const d = disputeOf(o, now);
    const why = !me ? 'Connect the referee’s wallet to rule.' : !state.wallet.onTestnet ? 'Switch your wallet to Testnet first.' : me !== o.referee ? `Only this order’s referee (${short(o.referee)}) can rule.` : '';
    const n = state.notes[`rule-${o.id}`];
    const btn = (ruling, ask, done, cls) =>
      signButton({ name: `rule-${ruling}-${o.id}`, stage: state.ruling === ruling ? signStage(state, `rule-${o.id}`) : 'ask', attrs: `data-act="rule" data-order="${o.id}" data-ruling="${ruling}"`, ask, busy: 'Waiting for your wallet…', done, ok: !why && d.ready && state.busy !== `rule-${o.id}`, cls });
    return `
    <section class="rsec act" id="order-${o.id}">
      <div class="rsec-h"><h2>Order #${o.id}${o.title ? ` <span class="h2t">${esc(o.title)}</span>` : ''}</h2><span class="amt-s">${unitsToUsdc(o.amount)} ${!state.token || state.token === TESTNET.usdc ? `${USDC_ICON}USDC` : 'test tokens'}</span></div>
      <ul class="rw">
        <li><span>Ordered</span><b>${o.expected_qty}</b></li>
        <li><span>Receiver counted</span>${countOf(o, 1)}</li>
        <li><span>Rep counted</span>${countOf(o, 3)}</li>
        <li><span>Agreed date</span><b>${esc(niceDateTs(o.invoice_by))}</b></li>
      </ul>
      ${d.ready ? '' : '<p class="aside">You can rule once both counts are unsealed, or after the agreed date.</p>'}
      ${why ? `<p class="aside warn">${esc(why)}</p>` : ''}
      ${n ? `<p class="dry ${n.kind}"><span>${n.kind === 'ok' ? '✓' : n.kind === 'no' ? '×' : '!'}</span>${esc(n.text)}</p>` : ''}
      <div class="acts end">${btn(2, 'Refund the buyer', 'Refunded', 'line')}${btn(1, 'It was delivered', 'Ruled', 'pri')}</div>
    </section>`;
  };
  return `${head}${accordion(state, 'disputes', own, { render, rowState: (o) => (disputeOf(o, now).ready ? { text: 'Ready to rule', kind: 'hold' } : { text: 'Waiting for the counts', kind: 'muted' }) })}`;
}
