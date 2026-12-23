// Each role's own dashboard: its cards, and only the orders that name it, with its next move.
import { disputeOf, unitsToUsdc } from '@ctp/core';
import { liveStatus } from './dashboard.js';
import { roleOn } from './signer.js';
import { pageOf } from './orderlist.js';
import { waitingOn } from './steps.js';
import { blindTitle, esc, isSample } from './util.js';

const sum = (list) => list.reduce((a, o) => a + BigInt(o.amount), 0n).toString();
const approved = (o) => o.invoice && o.supplier_approval && o.supplier_approval.invoice_hash === o.invoice.invoice_hash && o.supplier_approval.amount === o.invoice.amount;
const gateSealed = (o) => o.commits.some((c) => c.role === 1) && o.commits.some((c) => c.role === 3);

const card = (tone, k, v, sub) => `<div class="kpi ${tone}"><span class="k">${esc(k)}</span><b>${v}</b><span class="k2">${esc(sub)}</span></div>`;

/** `blind` hides what would give a counter the number: quantities in old titles, and the total. */
function list(state, key, orders, mine, yourMove, emptyText, { blind = false } = {}) {
  if (!orders.length) return `<section class="card empty">${esc(emptyText)}</section>`;
  const p = pageOf(state, key, orders, { yours: (o) => Boolean(yourMove(o)) });
  const rows = p.items
    .map((o) => {
      const w = waitingOn(o);
      const you = yourMove(o);
      return `<button type="button" class="orow" data-order="${o.id}" data-go="1">
        <span class="oid">#${o.id}</span>
        <span class="otext"><b>${esc((blind ? blindTitle(o.title) : o.title) || `Order ${o.id}`)}</b><small>${blind ? 'Count what arrives' : `${esc(unitsToUsdc(o.amount))} USDC`}</small></span>
        <span class="st ${you ? 'you' : w.kind}">${esc(you ?? w.text)}</span>
      </button>`;
    })
    .join('');
  return `<section class="card olist2"><div class="card-h"><b>${mine ? 'Orders that name you' : isSample(state) ? 'Sample orders' : 'All orders'}</b><span class="hint">Click one to act on it</span></div>${p.bar}${rows}${p.empty}${p.pager}</section>`;
}

export function roleDashboard(state, role) {
  const me = state.wallet.address;
  const head = `<header class="top"><h1>Dashboard</h1><div class="top-r">${liveStatus(state)}<button type="button" class="btn line" data-act="refresh">Refresh</button></div></header>`;
  const note = me ? '' : '<p class="aside">These are samples. Connect your wallet to see the orders that name you.</p>';
  const all = state.orders;

  if (role === 'supplier') {
    const mine = me ? all.filter((o) => o.supplier === me) : all;
    const open = mine.filter((o) => !o.paid && !o.refunded);
    const toAccept = open.filter((o) => !o.accepted);
    const toApprove = open.filter((o) => o.invoice && !approved(o));
    const ready = open.filter((o) => approved(o) && o.preview?.verdict === 1);
    const paid = mine.filter((o) => o.paid);
    const move = (o) => (o.paid || o.refunded ? null : !o.accepted ? 'Your move: accept' : o.invoice && !approved(o) ? 'Your move: approve' : approved(o) && o.preview?.verdict === 1 ? 'You can get paid now' : null);
    return `${head}${note}
      <div class="kpis">
        ${card('butter', 'To accept', toAccept.length, toAccept.length ? 'orders waiting for your yes' : 'nothing waiting')}
        ${card('sage', 'Invoices to approve', toApprove.length + ready.length, ready.length ? `${ready.length} ready to pay you now` : 'your approval is one of the five checks')}
        ${card('sky', 'Paid to you', `${unitsToUsdc(sum(paid))} <small>USDC</small>`, `${paid.length} paid order${paid.length === 1 ? '' : 's'}`)}
      </div>
      ${list(state, `dash-${role}`, mine, Boolean(me), move, 'No orders name this supplier yet.')}`;
  }

  if (role === 'signer') {
    const mine = me ? all.filter((o) => roleOn(o, me)) : all.filter((o) => o.accepted);
    const open = mine.filter((o) => o.accepted && !o.paid && !o.refunded);
    const sealed = (o) => o.commits.some((c) => c.signer === me);
    const unsealed = (o) => o.reveals.some((r) => r.signer === me);
    const toCount = me ? open.filter((o) => !sealed(o)) : [];
    const toUnseal = me ? open.filter((o) => sealed(o) && !unsealed(o) && gateSealed(o)) : [];
    const done = me ? mine.filter((o) => unsealed(o)) : [];
    const move = (o) => (!me || o.paid || o.refunded || !o.accepted ? null : !sealed(o) ? 'Your move: count' : !unsealed(o) && gateSealed(o) ? 'Your move: unseal' : null);
    return `${head}${note}
      <div class="kpis">
        ${card('butter', 'To count now', toCount.length, toCount.length ? 'seal your count' : 'nothing to count now')}
        ${card('sage', 'To unseal now', toUnseal.length, toUnseal.length ? 'both seals are in' : 'nothing to unseal now')}
        ${card('sky', 'Counted', done.length, 'counts you unsealed')}
      </div>
      ${list(state, `dash-${role}`, mine, Boolean(me), move, 'No accepted orders name this counter.', { blind: true })}`;
  }

  if (role === 'referee') {
    const mine = me ? all.filter((o) => o.referee === me) : all;
    const disputed = mine.filter((o) => !o.paid && !o.refunded && disputeOf(o)?.ready);
    return `${head}${note}
      <div class="kpis">
        ${card('butter', 'Disputes', disputed.length, disputed.length ? 'ready for your ruling' : 'nothing to rule on')}
        ${card('sage', 'Orders naming you', mine.length, 'you rule only on a count dispute')}
        ${card('sky', 'Open', mine.filter((o) => !o.paid && !o.refunded).length, 'not paid or refunded yet')}
      </div>
      ${list(state, `dash-${role}`, mine, Boolean(me), (o) => (disputed.includes(o) ? 'Your move: rule' : null), 'No orders name this referee.')}`;
  }
  return '';
}
