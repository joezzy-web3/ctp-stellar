// The live dashboard: orders, the five checks and the agent, read straight from the chain.
import { CODES } from '@ctp/core';
import { nextStep, waitingOn } from './steps.js';
import { esc, short, usdc, isSample, rowStatus } from './util.js';
import { ICONS } from './icons.js';
import { pageOf } from './orderlist.js';
import { sendLine } from './sendout.js';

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
    <div class="kpi butter"><span class="k">Waiting on someone</span><b>${waiting.length}</b><span class="k2">${waiting.length ? 'see below who acts next' : 'nothing waiting'}</span></div>
    <div class="kpi sky"><span class="k">Paid to suppliers</span><b>${usdc(sum(paid))} <small>USDC</small></b><span class="k2">${n(paid.length, 'paid order', 'paid orders')}</span></div>
  </div>`;
}

function pips(o) {
  return `<span class="pips" aria-label="${o.checks.filter((c) => c.ok).length} of 5 checks pass">${o.checks
    .map((c) => `<i class="${c.ok ? (o.paid ? 'on done' : 'on') : ''}" title="${esc(c.name)}: ${c.ok ? 'passes' : 'open'}"></i>`)
    .join('')}</span>`;
}

function book(state, sel) {
  const { orders } = state;
  const selected = sel?.id;
  if (!orders.length) return '<div class="card empty">No orders on this escrow yet.</div>';
  // A link to one order opens the tab and page that hold it, once.
  const p = pageOf(state, 'book', orders, { yours: (o) => Boolean(o.preview?.codes?.includes(3)), focus: state.bookFocus ?? null });
  state.bookFocus = null;
  const rows = p.items
    .map(
      (o) => `
    <button type="button" class="row${o.id === selected ? ' sel' : ''}" data-order="${o.id}" title="${esc(nextStep(o)?.label ? `Next: ${nextStep(o).label}` : 'See its checks')}">
      <span class="mono">#${o.id}</span>
      <span class="otitle">${o.title ? esc(o.title) : `Supplier ${esc(short(o.supplier))}`}</span>
      <span class="num">${usdc(o.amount)}</span>
      ${pips(o)}
      ${o.preview?.codes?.includes(3) ? rowStatus('Counts don’t match', 'bad') : rowStatus(waitingOn(o).text)}
    </button>${o.id === selected ? `<div class="inrow">${detail(o, state)}</div>` : ''}`,
    )
    .join('');
  return `
  <div class="card book">
    <div class="card-h"><b>${isSample(state) ? 'Sample orders' : 'Order book'}</b></div>
    ${p.bar}
    <div class="row head"><span>#</span><span>Order</span><span>USDC</span><span>Checks</span><span>Status</span></div>
    ${rows}${p.empty}${p.pager}
  </div>`;
}

function reasonFor(o) {
  if (o.paid) return 'Cleared and paid to the supplier’s own account.';
  if (o.refunded) return 'Refunded to the buyer. Nothing was paid out.';
  const codes = o.preview?.codes ?? [];
  if (!codes.length) return 'Every check passes. The next payment request clears it.';
  return codes.map((c) => CODES[c] ?? `code ${c}`).join('; ').replace(/^./, (m) => m.toUpperCase()) + '.';
}

const ROW_ICON = { invoice: 'invoice', count: 'box', approval: 'sign', amount: 'coin', hold: 'timer' };

/** What each check row shows: its value and a detail line, from the order as the contract keeps it. */
function rowFacts(o, c) {
  const inv = o.invoice;
  const byRole = (role) => o.reveals.find((r) => r.role === role)?.qty;
  switch (c.key) {
    case 'invoice':
      return [inv ? short(inv.invoice_hash) : '—', inv ? (inv.submitted_by === o.agent ? 'Filed by the agent' : 'Filed') : 'Not filed yet'];
    case 'count': {
      const rv = byRole(1), rp = byRole(3);
      if (rv != null && rp != null) return [`${rv} / ${rp}`, rv === rp && rv === o.expected_qty ? 'Both counts match' : 'Counts differ'];
      return [`${o.reveals.length} of 2`, 'Counts unsealed'];
    }
    case 'approval':
      return [c.ok ? 'Signed' : 'Not yet', 'By the supplier'];
    case 'amount':
      return [`${usdc(inv ? inv.amount : o.amount)} USDC`, inv ? (c.ok ? 'Matches the order' : 'Checked against the order') : 'Order total'];
    case 'hold':
      return [c.ok ? 'Ended' : 'Running', 'Supplier’s payout cool-off'];
    default:
      return ['', ''];
  }
}

function pill(o, passed, unknown) {
  if (o.paid) return '<span class="st ok">Paid</span>';
  if (o.refunded) return '<span class="st muted">Refunded</span>';
  if (unknown) return '<span class="st muted">Checking</span>';
  return passed === 5 ? '<span class="st ok">Ready</span>' : '<span class="st hold">Held</span>';
}

function tile(icon, label, { href, act, off, oid } = {}) {
  const inner = `<span>${ICONS[icon]}</span><small>${label}</small>`;
  if (off) return `<span class="tile off" aria-disabled="true">${inner}</span>`;
  if (href) return `<a class="tile" href="${esc(href)}" target="_blank" rel="noopener">${inner}</a>`;
  return `<button type="button" class="tile" data-act="${act}" data-oid="${oid}">${inner}</button>`;
}

function detail(o, state) {
  if (!o) return '';
  const passed = o.checks.filter((c) => c.ok).length;
  const unknown = o.checks.some((c) => c.unknown);
  const mine = (state.events ?? []).filter((e) => e.order_id === o.id);
  const paidTx = mine.find((e) => e.words === 'Cleared and paid')?.tx;
  const seg = (c) => (c.ok ? 'ok' : unknown || o.refunded ? 'off' : 'wait');
  const rows = o.checks
    .map((c) => {
      const [value, sub] = rowFacts(o, c);
      const word = c.ok ? 'Cleared' : unknown ? 'Unverified' : o.refunded ? '—' : 'Waiting';
      return `<li><span class="lt">${ICONS[ROW_ICON[c.key]]}</span><div><b>${esc(c.name)}</b><small>${esc(sub)}</small></div><div class="r"><b class="mono">${esc(value)}</b><small class="${seg(c)}">${word}</small></div></li>`;
    })
    .join('');
  const hist = state.historyOrder === o.id
    ? `<ul class="ohist">${mine.length ? mine.slice(0, 8).map((e) => `<li><span>${esc(e.words)}</span><a class="mono" href="${esc(state.explorer)}/tx/${esc(e.tx)}" target="_blank" rel="noopener">${esc(String(e.tx).slice(0, 8))} ↗</a></li>`).join('') : '<li><span class="hint">No events for this order in the node’s recent window.</span></li>'}</ul>`
    : '';
  return `
  <div class="card ocard"${waitingOn(o).kind === 'hold' ? ` data-trace="${o.id}:${esc(waitingOn(o).text)}"` : ''}>
    <div class="card-h"><b>Order #${o.id}</b><span class="hint">${unknown ? 'not verified' : `${passed} of 5 checks`}</span></div>
    ${o.title ? `<p class="dtitle">${esc(o.title)}</p>` : ''}
    <div class="oamt"><b>${esc(usdc(o.amount))}</b><small>USDC</small>${pill(o, passed, unknown)}</div>
    <div class="oseg" role="img" aria-label="${passed} of 5 checks pass">${o.checks.map((c) => `<i class="${seg(c)}"></i>`).join('')}</div>
    <ul class="oled">${rows}</ul>
    <p class="why">${esc(unknown ? 'Couldn’t get the contract’s answer for this order right now; nothing is shown as passed until it can be verified.' : reasonFor(o))}</p>
    <div class="otiles">
      ${tile('receipt', 'Payment', paidTx ? { href: `${state.explorer}/tx/${paidTx}` } : { off: true })}
      ${tile('external', 'Explorer', { href: `${state.explorer}/contract/${state.escrow}` })}
      ${tile('invoice', 'Invoice', { act: 'tile-invoice', oid: o.id })}
      ${tile('history', 'History', { act: 'tile-history', oid: o.id })}
      ${tile('link', 'Link', { act: 'tile-link', oid: o.id })}
    </div>
    ${sendLine(state, o)}
    ${hist}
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

function feed(events, explorer, err, loaded, all) {
  if (!events.length && err) return `<div class="card"><div class="card-h"><b>Activity</b></div><p class="why">Couldn’t read events from Stellar: <span class="mono">${esc(err)}</span></p></div>`;
  if (!events.length && !loaded) return `<div class="card"><div class="card-h"><b>Activity</b><span class="hint">reading the contract’s events…</span></div><div class="sk-in" aria-hidden="true">${['62%', '48%', '56%'].map((w) => `<i class="sk" style="width:${w};height:14px"></i>`).join('')}</div></div>`;
  if (!events.length) return '<div class="card"><div class="card-h"><b>Activity</b></div><p class="why">No escrow events in the node’s recent window.</p></div>';
  const rows = events
    .slice(0, all ? 30 : 6)
    .map(
      (e) => `<li><span class="mono t">${esc(fmtTime(e.at))}</span><span>${e.order_id ? `<b>#${e.order_id}</b> ` : ''}${esc(e.words)}</span><a class="mono" href="${esc(explorer)}/tx/${esc(e.tx)}" target="_blank" rel="noopener">${esc(String(e.tx).slice(0, 8))} ↗</a></li>`,
    )
    .join('');
  return `<div class="card"><div class="card-h"><b>Activity</b><span class="hint">from the contract’s own events</span></div><ul class="feed">${rows}</ul>${events.length > 6 ? `<button type="button" class="link" data-act="feed-all">${all ? 'Show fewer' : `Show all ${events.length}`}</button>` : ''}</div>`;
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
    return `${head}<div class="grid"><div class="col">${book(state, sel)}</div><div class="col side-col"><div class="side-card">${detail(sel, state)}</div></div></div>`;
  }
  if (only === 'agent') {
    return `${head}<div class="grid"><div class="col">${agentCard(state, sel)}${earnCard(state)}${feed(state.events, explorer, state.eventsError, state.eventsCursor != null, state.feedAll)}</div><div class="col side-col"><div class="side-card">${detail(sel, state)}</div></div></div>`;
  }
  return `${head}
    ${kpis(orders)}
    <div class="grid">
      <div class="col">${book(state, sel)}${feed(state.events, explorer, state.eventsError, state.eventsCursor != null, state.feedAll)}</div>
      <div class="col side-col"><div class="side-card">${detail(sel, state)}</div>${agentCard(state, sel)}</div>
    </div>`;
}
