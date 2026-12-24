// The first few seconds, before Stellar has answered. One set of grey shapes in the layout of the
// page that is coming, then one swap to the real thing. Until then nothing here says "0" or
// "no orders": we don't know that yet, and it would read as an answer.
import { liveStatus } from './dashboard.js';
import { esc } from './util.js';

const bar = (w, h = 12) => `<i class="sk" style="width:${w};height:${h}px"></i>`;
const times = (n, f) => Array.from({ length: n }, (_, i) => f(i)).join('');
const WIDTHS = ['62%', '48%', '56%'];

const kpis = (tones) => `<div class="kpis">${tones.map((t) => `<div class="kpi ${t}">${bar('52%', 15)}${bar('68%', 40)}${bar('44%', 13)}</div>`).join('')}</div>`;
const rows = (n) => times(n, (i) => `<div class="sk-row">${bar('28px')}${bar(WIDTHS[i % 3])}${bar('110px')}</div>`);
const list = () => `<section class="card olist2"><div class="card-h">${bar('130px', 15)}</div><div class="lbar">${bar('190px', 30)}</div>${rows(3)}</section>`;
const side = () => `<div class="card">${bar('90px', 15)}${bar('70%')}${bar('150px', 34)}${bar('100%', 12)}${times(5, () => bar('100%', 34))}</div>`;
const form = () => `<section class="rsec act">${bar('46%', 20)}${bar('70%')}${bar('58%')}${bar('100%', 46)}</section>`;

const columns = (left) => `<div class="grid"><div class="col">${left}</div><div class="col side-col">${side()}</div></div>`;
const LAYOUT = {
  buyer: () => kpis(['sage', 'butter', 'sky']) + columns(list()),
  role: () => kpis(['butter', 'sage', 'sky']) + list(),
  orders: () => columns(list()),
  cards: form,
  list,
};

/** Shapes alone, for a part of a page. */
export const skeleton = (kind) => `<div class="sk-page" role="status"><span class="sr">Loading</span><div class="sk-in" aria-hidden="true">${LAYOUT[kind]()}</div></div>`;

/** True until the first full read of this escrow has landed. */
export const firstLoad = (state) => state.updatedAt === null;

/** The page that stands in for `kind` until the first read lands, or says that it can't. */
export function loadingPage(state, title, kind) {
  const head = `<header class="top"><h1>${esc(title)}</h1><div class="top-r">${liveStatus(state)}${kind === 'cards' ? '' : '<button type="button" class="btn line" data-act="refresh">Refresh</button>'}</div></header>`;
  return head + (state.error ? '<section class="card empty">Can’t reach Stellar right now. Your orders are safe on the chain; this page keeps trying.</section>' : skeleton(kind));
}

/** Which pages are built from the chain, and the shape each one takes. The rest never wait. */
export function waitsFor({ role, page }) {
  if (role === 'buyer') return page === 'orders' ? ['Orders', 'orders'] : page ? null : ['Dashboard', 'buyer'];
  if (role === 'agent') return page ? null : ['Agent', 'orders'];
  if (role === 'supplier') return { '': ['Dashboard', 'role'], accept: ['To accept', 'cards'], invoices: ['Invoices', 'cards'], send: ['Send to another chain', 'cards'] }[page] ?? null;
  if (role === 'signer') return page ? null : ['Dashboard', 'role'];
  if (role === 'referee') return { '': ['Dashboard', 'role'], disputes: ['Disputes', 'cards'] }[page] ?? null;
  return null;
}
