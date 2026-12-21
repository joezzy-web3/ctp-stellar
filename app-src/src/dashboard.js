// The live dashboard: orders, the five checks and the agent, read straight from the chain.
import { CODES } from '@ctp/core';
import { nextStep, waitingOn } from './steps.js';
import { esc, short, usdc } from './util.js';

const fmtTime = (t) => { const d = new Date(t); return `${d.toLocaleDateString([], { month: 'short', day: 'numeric' })} · ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`; };

const STATUS_STYLE = {
  Paid: 'ok',
  'Ready to pay': 'ok',
  Held: 'hold',
  'Needs invoice': 'muted',
  Accepted: 'muted',
  Proposed: 'muted',
  Refunded: 'muted',
};

function sum(list) {
  return list.reduce((a, o) => a + BigInt(o.amount), 0n).toString();
}

function kpis(orders) {
  const open = orders.filter((o) => !o.paid && !o.refunded);
  const paid = orders.filter((o) => o.paid);
  // Ready-to-pay orders only wait for the agent's next pass; every other open order waits on a person.
  const waiting = open.filter((o) => o.status !== 'Ready to pay');
  const n = (k, one, many) => `${k} ${k === 1 ? one : many}`;
  return `
  <div class="kpis">
    <div class="kpi sage"><span class="k">Held in escrow</span><b>${usdc(sum(open))} <small>USDC</small></b><span class="k2">${n(open.length, 'open order', 'open orders')}</span></div>
    <div class="kpi butter"><span class="k">Waiting on someone</span><b>${waiting.length}</b><span class="k2">${waiting.length ? 'see below who acts next' : 'nobody is blocking'}</span></div>
    <div class="kpi sky"><span class="k">Paid to suppliers</span><b>${usdc(sum(paid))} <small>USDC</small></b><span class="k2">${n(paid.length, 'paid order', 'paid orders')}</span></div>
  </div>`;
}

function pips(o) {
  return `<span class="pips" aria-label="${o.checks.filter((c) => c.ok).length} of 5 checks pass">${o.checks
    .map((c) => `<i class="${c.ok ? (o.paid ? 'on done' : 'on') : ''}" title="${esc(c.name)}: ${c.ok ? 'passes' : 'open'}"></i>`)
    .join('')}</span>`;
}

function book(orders, selected) {
  if (!orders.length) return '<div class="card empty">No orders on this escrow yet.</div>';
  const rows = [...orders]
    .reverse()
    .map(
      (o) => `
    <button type="button" class="row${o.id === selected ? ' sel' : ''}" data-order="${o.id}" title="${esc(nextStep(o)?.label ? `Next: ${nextStep(o).label}` : 'See its checks')}">
      <span class="mono">#${o.id}</span>
      <span class="otitle">${o.title ? esc(o.title) : `Supplier ${esc(short(o.supplier))}`}</span>
      <span class="num">${usdc(o.amount)}</span>
      ${pips(o)}
      <span class="st ${waitingOn(o).kind}">${esc(waitingOn(o).text)}</span>
    </button>`,
    )
    .join('');
  return `
  <div class="card book">
    <div class="card-h"><b>Order book</b><span class="hint">Click an order to go to its next step</span></div>
    <div class="row head"><span>#</span><span>Order</span><span>USDC</span><span>Checks</span><span>Status</span></div>
    ${rows}
  </div>`;
}

function arc(i, on, color) {
  // Five equal segments on a half circle, small gaps between them.
  const r = 80, cx = 100, cy = 100, gap = 0.05;
  const a0 = Math.PI + (i / 5) * Math.PI + gap / 2;
  const a1 = Math.PI + ((i + 1) / 5) * Math.PI - gap / 2;
  const p = (a) => `${(cx + r * Math.cos(a)).toFixed(1)} ${(cy + r * Math.sin(a)).toFixed(1)}`;
  return `<path d="M${p(a0)} A${r} ${r} 0 0 1 ${p(a1)}" fill="none" stroke="${on ? color : '#E4E7EC'}" stroke-width="16"></path>`;
}

function reasonFor(o) {
  if (o.paid) return 'Cleared and paid to the supplier’s own account.';
  const codes = o.preview?.codes ?? [];
  if (!codes.length) return 'Every check passes. The next payment request clears it.';
  return codes.map((c) => CODES[c] ?? `code ${c}`).join('; ').replace(/^./, (m) => m.toUpperCase()) + '.';
}

function detail(o) {
  if (!o) return '';
  const passed = o.checks.filter((c) => c.ok).length;
  const color = passed === 5 ? '#1E8E5E' : '#E3B23C';
  return `
  <div class="card">
    <div class="card-h"><b>Order #${o.id}</b><span class="hint">${o.checks.some((c) => c.unknown) ? 'not verified' : `${passed} of 5 checks`}</span></div>
    ${o.title ? `<p class="dtitle">${esc(o.title)}</p>` : ''}
    <svg viewBox="0 0 200 112" class="gauge" role="img" aria-label="${passed} of 5 checks pass">
      ${o.checks.map((c, i) => arc(i, c.ok, color)).join('')}
      <text x="100" y="98" text-anchor="middle" font-size="24" font-weight="600" fill="#10264A">${o.paid ? 'Paid' : o.checks.some((c) => c.unknown) ? '…' : passed === 5 ? 'Ready' : 'Held'}</text>
    </svg>
    <ul class="checks">${o.checks.map((c) => `<li class="${c.ok ? 'ok' : 'no'}"><span>${c.ok ? '✓' : '·'}</span>${esc(c.name)}</li>`).join('')}</ul>
    <p class="why">${esc(o.checks.some((c) => c.unknown) ? 'Couldn’t get the contract’s answer for this order right now; nothing is shown as passed until it can be verified.' : reasonFor(o))}</p>
  </div>`;
}

function agentLine(o) {
  if (!o) return 'No orders yet. I invoice each one as soon as the supplier accepts it.';
  if (o.paid) return `Order ${o.id} is paid. I only ever asked; the contract decided.`;
  if (o.status === 'Ready to pay') return `Order ${o.id} would clear now. I’ll ask the contract to pay it on my next pass.`;
  if (!o.invoice) return `Order ${o.id} needs its invoice. I’ll submit it as soon as it’s in my folder.`;
  const codes = o.preview?.codes ?? [];
  if (codes.includes(5)) return `Order ${o.id} is waiting on the supplier’s approval. I’ll pay it the moment the contract would clear it.`;
  return `Order ${o.id} is held: ${(codes.map((c) => CODES[c]).join('; ') || 'a check is open')}.`;
}

function agentCard(state, o) {
  return `
  <div class="card agent">
    <div class="agent-h"><span class="mark"><i class="flag"></i></span><div><b>Agent</b><span>${esc(short(state.agent))} · ${state.agentListed ? 'listed by the buyer' : 'not listed'}</span></div></div>
    <p class="bubble">${esc(agentLine(o))}</p>
  </div>`;
}

function feed(events, explorer, err, loaded) {
  if (!events.length && err) return `<div class="card"><div class="card-h"><b>Activity</b></div><p class="why">Couldn’t read events from Stellar: <span class="mono">${esc(err)}</span></p></div>`;
  if (!events.length) return `<div class="card"><div class="card-h"><b>Activity</b></div><p class="why">${loaded ? 'No escrow events in the node’s recent window.' : 'Reading the contract’s events…'}</p></div>`;
  const rows = events
    .slice(0, 12)
    .map(
      (e) => `<li><span class="mono t">${esc(fmtTime(e.at))}</span><span>${e.order_id ? `<b>#${e.order_id}</b> ` : ''}${esc(e.words)}</span><a class="mono" href="${esc(explorer)}/tx/${esc(e.tx)}" target="_blank" rel="noopener">${esc(String(e.tx).slice(0, 8))} ↗</a></li>`,
    )
    .join('');
  return `<div class="card"><div class="card-h"><b>Activity</b><span class="hint">from the contract’s own events</span></div><ul class="feed">${rows}</ul></div>`;
}

function earnCard(state) {
  const e = state.earnings;
  const bal = e?.usdc != null ? `<b>${esc(e.usdc)} <small>USDC earned</small></b>` : `<b><small>${e?.address ? 'Reading the balance…' : 'Earnings wallet not set yet'}</small></b>`;
  return `<div class="card earn"><div class="card-h"><b>Earnings</b><span class="hint">x402 · $0.01 per pre-clear</span></div>
    ${bal}
    <p>Other agents pay to ask: would this order clear if paid now, and what stops it? The answer comes from the contract’s own preview. Paid to a wallet that signs nothing else.</p>
    <p class="mono hint">GET /api/preclear?order=&lt;id&gt;${e?.address ? ` · pays ${esc(short(e.address))}` : ''}</p></div>`;
}

export function liveStatus({ error, loading, updatedAt }) {
  if (error) return '<span class="live err">Can’t reach Stellar · retrying</span>';
  const t = updatedAt ? ` · ${new Date(updatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}` : '';
  return `<span class="live"><i></i>${loading && !updatedAt ? 'Reading the chain…' : `Live · testnet${t}`}</span>`;
}

/** `only` narrows the page: 'orders' shows the book and the detail without the KPIs and agent. */
export function dashboard(state, { title = 'Dashboard', only = null } = {}) {
  const { orders, selected, explorer } = state;
  const sel = orders.find((o) => o.id === selected) ?? orders[orders.length - 1];
  const head = `<header class="top"><h1>${esc(title)}</h1><div class="top-r">${liveStatus(state)}<button type="button" class="btn line" data-act="refresh">Refresh</button></div></header>`;
  if (only === 'orders') {
    return `${head}<div class="grid"><div class="col">${book(orders, sel?.id)}</div><div class="col side-col">${detail(sel)}</div></div>`;
  }
  if (only === 'agent') {
    return `${head}<div class="grid"><div class="col">${agentCard(state, sel)}${earnCard(state)}${feed(state.events, explorer, state.eventsError, state.eventsCursor != null)}</div><div class="col side-col">${detail(sel)}</div></div>`;
  }
  return `${head}
    ${kpis(orders)}
    <div class="grid">
      <div class="col">${book(orders, sel?.id)}${feed(state.events, explorer, state.eventsError, state.eventsCursor != null)}</div>
      <div class="col side-col">${detail(sel)}${agentCard(state, sel)}</div>
    </div>`;
}
