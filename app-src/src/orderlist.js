// Every list of orders: tabs, search, eight to a page, and what needs doing first.
import { blindTitle, esc, usdc } from './util.js';

export const PER_PAGE = 8;
const closed = (o) => o.paid || o.refunded;

const TABS = {
  open: ['Open', (o) => !closed(o)],
  paid: ['Paid', (o) => o.paid],
  refunded: ['Refunded', (o) => o.refunded],
  all: ['All', () => true],
};

/** Open orders: your move first, then ready to pay, then the soonest agreed date. Closed ones: newest first. */
export function sortOrders(orders, yours = () => false) {
  const rank = (o) => (closed(o) ? 3 : yours(o) ? 0 : o.status === 'Ready to pay' ? 1 : 2);
  return [...orders].sort((a, b) => rank(a) - rank(b) || (closed(a) ? b.id - a.id : a.invoice_by - b.invoice_by || b.id - a.id));
}

/** Matches an order's number ("#12" or "12") or words in its title. */
export function matches(o, q) {
  const s = q.trim().toLowerCase();
  if (!s) return true;
  if (/^#?\d+$/.test(s) && String(o.id) === s.replace('#', '')) return true;
  return !s.startsWith('#') && (o.title ?? '').toLowerCase().includes(s);
}

/**
 * The slice of `orders` to show for the list `key`, with its tab bar and pager.
 * `focus` opens the tab and page that hold that order, once.
 */
export function pageOf(state, key, orders, { yours, focus = null } = {}) {
  const ui = (state.lists[key] ??= { tab: null, page: 0 });
  const q = state.inputs[`q-${key}`] ?? '';
  const target = focus != null ? orders.find((o) => o.id === focus) : null;
  if (target && !TABS[ui.tab ?? 'open'][1](target)) ui.tab = target.paid ? 'paid' : target.refunded ? 'refunded' : 'open';
  // Until a tab is chosen: open orders, or everything when none are open.
  const tab = ui.tab ?? (orders.some((o) => !closed(o)) ? 'open' : 'all');
  const hits = sortOrders(orders.filter((o) => TABS[tab][1](o) && (target ? true : matches(o, q))), yours);
  const pages = Math.max(1, Math.ceil(hits.length / PER_PAGE));
  if (target) ui.page = Math.floor(hits.findIndex((o) => o.id === focus) / PER_PAGE);
  const page = Math.min(ui.page, pages - 1);
  const at = page * PER_PAGE;

  const tabs = Object.entries(TABS)
    .map(([k, [label, test]]) => [k, label, orders.filter(test).length])
    .filter(([k, , n]) => k !== 'refunded' || n)
    .map(([k, label, n]) => `<button type="button" class="ltab${k === tab ? ' on' : ''}" aria-pressed="${k === tab}" data-act="list-tab" data-list="${key}" data-tab="${k}">${label} <i>${n}</i></button>`)
    .join('');
  // Pages that only ever list open orders need no tabs; a handful of orders needs no search box.
  const search = orders.length > PER_PAGE ? `<input id="q-${key}" data-in="q-${key}" data-search="${key}" class="lsearch" type="search" autocomplete="off" placeholder="Search item or #" aria-label="Search orders" value="${esc(q)}">` : '';
  const step = (d, label, off) => `<button type="button" class="lstep" aria-label="${label}" data-act="list-page" data-list="${key}" data-page="${page + d}" ${off ? 'disabled' : ''}>${d < 0 ? '‹' : '›'}</button>`;
  return {
    items: hits.slice(at, at + PER_PAGE),
    bar: orders.some(closed) || search ? `<div class="lbar">${orders.some(closed) ? `<div class="ltabs">${tabs}</div>` : ''}${search}</div>` : '',
    empty: hits.length ? '' : `<p class="lempty">${q ? 'No order matches that search.' : 'Nothing here.'}</p>`,
    pager: pages > 1 ? `<div class="lpager"><span>${at + 1}–${Math.min(at + PER_PAGE, hits.length)} of ${hits.length}</span>${step(-1, 'Previous page', page === 0)}${step(1, 'Next page', page === pages - 1)}</div>` : '',
  };
}

/**
 * A page of action cards, one open at a time: the rest are single rows. Up to three orders stay
 * open in full. `render(o)` is the full card; `rowState(o)` is { text, kind } for the closed row.
 */
export function accordion(state, key, orders, { render, rowState, yours, blind = false }) {
  if (orders.length <= 3) return orders.map(render).join('');
  const focus = state.focusOrder != null && orders.some((o) => o.id === state.focusOrder) ? state.focusOrder : null;
  if (focus != null) state.lists[key] = { ...(state.lists[key] ?? { tab: null, page: 0 }), opened: focus };
  const p = pageOf(state, key, orders, { yours, focus });
  const ui = state.lists[key];
  // Before anything is clicked, the first order that needs you is open; 0 means all closed.
  const opened = ui.opened ?? p.items[0]?.id;
  const rows = p.items
    .map((o) => {
      const s = rowState(o);
      const on = o.id === opened;
      const row = `<button type="button" class="orow arow${on ? ' on' : ''}" aria-expanded="${on}" data-act="list-open" data-list="${key}" data-oid="${o.id}">
        <span class="oid">#${o.id}</span><span class="otext"><b>${esc((blind ? blindTitle(o.title) : o.title) || `Order ${o.id}`)}</b><small>${blind ? 'Count what arrives' : `${esc(usdc(o.invoice?.amount ?? o.amount))} USDC`}</small></span><span class="st ${s.kind}">${esc(s.text)}</span></button>`;
      return on ? `${row}<div class="aopen">${render(o)}</div>` : row;
    })
    .join('');
  return `<section class="card olist2 acc">${p.bar}${rows}${p.empty}${p.pager}</section>`;
}
