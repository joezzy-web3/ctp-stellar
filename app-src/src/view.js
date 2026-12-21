// Pure rendering: state in, HTML out. Every value from the chain is escaped.
import { CODES, unitsToUsdc } from '@ctp/core';

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const short = (a) => (a ? `${a.slice(0, 4)}…${a.slice(-4)}` : '—');
const usdc = (u) => unitsToUsdc(u ?? '0');
const fmtTime = (t) => { const d = new Date(t); return `${d.toLocaleDateString([], { month: 'short', day: 'numeric' })} · ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`; };
const USDC_ICON = '<img src="../assets/usdc.svg" alt="" class="tok">';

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
  const held = orders.filter((o) => o.status === 'Held');
  return `
  <div class="kpis">
    <div class="kpi hero"><span class="k">In escrow</span><b>${usdc(sum(open))} <small>${USDC_ICON}USDC</small></b><span class="k2">${open.length} open ${open.length === 1 ? 'order' : 'orders'}</span></div>
    <div class="kpi"><span class="k">Paid to suppliers</span><b>${usdc(sum(paid))}</b><span class="k2">${paid.length} ${paid.length === 1 ? 'order' : 'orders'}</span></div>
    <div class="kpi"><span class="k">Held</span><b>${held.length}</b><span class="k2 hold">${held.length ? 'waiting on a check' : 'nothing held'}</span></div>
    <div class="kpi"><span class="k">Orders</span><b>${orders.length}</b><span class="k2">on this escrow</span></div>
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
    <button type="button" class="row${o.id === selected ? ' sel' : ''}" data-order="${o.id}">
      <span class="mono">#${o.id}</span>
      <span>Supplier ${esc(short(o.supplier))}</span>
      <span class="num">${usdc(o.amount)}</span>
      ${pips(o)}
      <span class="st ${STATUS_STYLE[o.status] ?? 'muted'}">${esc(o.status)}</span>
    </button>`,
    )
    .join('');
  return `
  <div class="card book">
    <div class="card-h"><b>Order book</b><span class="hint">Checks: invoice · count · approval · amount · hold</span></div>
    <div class="row head"><span>#</span><span>Supplier</span><span>USDC</span><span>Checks</span><span>Status</span></div>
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
    <div class="card-h"><b>Order #${o.id}</b><span class="hint">${passed} of 5 checks</span></div>
    <svg viewBox="0 0 200 112" class="gauge" role="img" aria-label="${passed} of 5 checks pass">
      ${o.checks.map((c, i) => arc(i, c.ok, color)).join('')}
      <text x="100" y="98" text-anchor="middle" font-size="24" font-weight="600" fill="#10264A">${o.paid ? 'Paid' : passed === 5 ? 'Ready' : 'Held'}</text>
    </svg>
    <ul class="checks">${o.checks.map((c) => `<li class="${c.ok ? 'ok' : 'no'}"><span>${c.ok ? '✓' : '·'}</span>${esc(c.name)}</li>`).join('')}</ul>
    <p class="why">${esc(reasonFor(o))}</p>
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
    <a class="btn ghost" href="#judge" aria-disabled="true">Run the agent · soon</a>
  </div>`;
}

function feed(events, explorer) {
  if (!events.length) return '<div class="card"><div class="card-h"><b>Activity</b></div><p class="why">No escrow events in the last few days.</p></div>';
  const rows = events
    .slice(0, 12)
    .map(
      (e) => `<li><span class="mono t">${esc(fmtTime(e.at))}</span><span>${e.order_id ? `<b>#${e.order_id}</b> ` : ''}${esc(e.words)}</span><a class="mono" href="${esc(explorer)}/tx/${esc(e.tx)}" target="_blank" rel="noopener">${esc(String(e.tx).slice(0, 8))} ↗</a></li>`,
    )
    .join('');
  return `<div class="card"><div class="card-h"><b>Activity</b><span class="hint">from the contract’s own events</span></div><ul class="feed">${rows}</ul></div>`;
}

export function render(state) {
  const { orders, selected, error, loading, updatedAt, explorer, escrow } = state;
  const sel = orders.find((o) => o.id === selected) ?? orders[orders.length - 1];
  const status = error
    ? `<span class="live err">Can’t reach Stellar · retrying</span>`
    : `<span class="live"><i></i>${loading && !updatedAt ? 'Reading the chain…' : `Live · testnet${updatedAt ? ` · ${new Date(updatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}` : ''}`}</span>`;
  return `
  <aside class="side">
    <a class="brand" href="../"><i class="flag"></i>Clear to Pay</a>
    <nav aria-label="Console">
      <a class="on" href="#orders">Orders</a>
      <span class="soon">Inbox</span>
      <span class="soon">People</span>
      <span class="soon">Receipts</span>
      <span class="soon">Judge mode</span>
    </nav>
    <a class="escrow" href="${esc(explorer)}/contract/${esc(escrow)}" target="_blank" rel="noopener">Escrow <span class="mono">${esc(short(escrow))}</span><br>Stellar testnet ↗</a>
  </aside>
  <main id="orders">
    <header class="top"><h1>Orders</h1><div class="top-r">${status}<button type="button" class="btn line" data-refresh>Refresh</button></div></header>
    ${kpis(orders)}
    <div class="grid">
      <div class="col">${book(orders, sel?.id)}${feed(state.events, explorer)}</div>
      <div class="col side-col">${detail(sel)}${agentCard(state, sel)}</div>
    </div>
  </main>`;
}
