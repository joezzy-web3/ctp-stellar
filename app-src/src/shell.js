// The frame around every page: role tabs, the testnet banner, the role's guide, the role card.
import { ROLE, TESTNET } from '@ctp/core';
import { escrowMenu } from './escrows.js';
import { ICONS } from './icons.js';
import { esc, isSample, short } from './util.js';

export const ROLES = {
  buyer: {
    name: 'Buyer',
    line: 'Orders and the money. Only the buyer’s wallet signs here.',
    nav: [['', 'Dashboard', 0, 'dashboard'], ['new', 'New order', 0, 'plus'], ['orders', 'Orders', 0, 'list'], ['people', 'People', 0, 'person'], ['escrows', 'Escrows', 0, 'vault']],
    guide: [
      ['Create an order', 'Supplier, lines, who counts. Your wallet stays shut until Review.'],
      ['Sign once', 'The total locks in the escrow.'],
      ['Watch it clear', 'Five checks. The agent asks; the contract decides.'],
    ],
  },
  signer: {
    name: 'Delivery signer',
    line: 'Count what arrived. Your number stays sealed until both are in.',
    nav: [['', 'Dashboard', 0, 'dashboard'], ['counts', 'My counts', 0, 'count']],
    guide: [
      ['Count', 'Seal your number. Nobody can read it.'],
      ['Unseal', 'Once both seals are in.'],
      ['Compared', 'The contract checks the counts match.'],
    ],
  },
  supplier: {
    name: 'Supplier',
    line: 'Accept orders, name your rep, approve your invoice.',
    nav: [['', 'Dashboard', 0, 'dashboard'], ['accept', 'To accept', 0, 'inbox'], ['invoices', 'Invoices', 0, 'file'], ['transfers', 'Transfers', 0, 'external']],
    guide: [
      ['Accept', 'Agree the date and name who counts for you.'],
      ['Deliver', 'The agent submits your invoice.'],
      ['Approve', 'Your approval is one of the five checks.'],
    ],
  },
  agent: {
    name: 'Agent',
    line: 'Submits invoices and asks to pay. It can’t overrule a check.',
    nav: [['', 'Agent', 0, 'agent']],
    guide: [
      ['Reads', 'Orders and invoice files, on its own.'],
      ['Asks', 'Submits the invoice, then asks to pay.'],
      ['Can’t overrule', 'A failed check means nothing moves.'],
    ],
  },
  referee: {
    name: 'Referee',
    line: 'Rules only when the counts don’t confirm the delivery.',
    nav: [['', 'Dashboard', 0, 'dashboard'], ['disputes', 'Disputes', 0, 'scale']],
    guide: [
      ['Mismatch', 'The counts disagree, so the order holds.'],
      ['No-show', 'Or a side never counted by the date.'],
      ['Rule', 'Delivered, or refund.'],
    ],
  },
  judge: {
    name: 'Judge mode',
    line: 'One button, a whole order on testnet, seven ways to cheat.',
    nav: [['', 'Live tour', 0, 'shield']],
    guide: [
      ['Press run', 'A fresh cast and its own escrow, made for this run.'],
      ['Watch', 'Each step lands on testnet, with its link.'],
      ['Cheats refused', 'The contract names the check each one fails.'],
    ],
  },
};

function tabs(role) {
  return Object.entries(ROLES)
    .map(([k, r]) => `<a href="#/${k}" class="tab${k === role ? ' on' : ''}"${k === role ? ' aria-current="page"' : ''}>${esc(r.name)}</a>`)
    .join('');
}

function walletButton(w) {
  if (w.busy) return '<button type="button" class="btn line" disabled>Opening your wallet…</button>';
  if (!w.address) return '<button type="button" class="btn line" data-act="connect">Connect wallet</button>';
  if (w.silent) return '<button type="button" class="btn line" data-act="connect" title="Your wallet is locked, or on an account that hasn’t connected here">Reconnect wallet</button>';
  return `<button type="button" class="btn line mono" data-act="profile" title="Your wallet: copy the address or disconnect">${esc(short(w.address))}</button>`;
}

/** Who the connected wallet is on this escrow, in a few words. */
export function walletRoles(state) {
  const w = state.wallet;
  if (!w.address) return [];
  const out = [];
  if (state.admin && w.address === state.admin) out.push('buyer');
  if (w.supplier) out.push('supplier');
  if (w.role || state.orders.some((o) => o.rep === w.address && !o.paid)) out.push('signer');
  if (w.address === state.agent) out.push('agent');
  return out;
}

function roleCard(state, route) {
  const r = ROLES[route.role];
  const w = state.wallet;
  let who = route.role === 'judge' ? 'No wallet needed' : 'Not connected';
  let note = '';
  if (w.address) {
    who = short(w.address);
    const mine = walletRoles(state);
    const label = w.role ? ROLE[w.role] : null;
    if (state.updatedAt === null) note = '<p class="rc-note">Checking this wallet…</p>';
    else if (!w.onTestnet) note = '<p class="rc-note warn">Your wallet is not on Testnet. Switch it in the wallet’s settings.</p>';
    else if (w.touch) note = `<p class="rc-note${mine.includes('signer') || state.orders.some((o) => o.receiver === w.address || o.approver === w.address) ? ' ok' : ''}">Fingerprint account. It only counts; it never holds money.</p>`;
    else if (mine.includes(route.role)) note = `<p class="rc-note ok">This wallet is the ${esc(label && route.role === 'signer' ? label.toLowerCase() : r.name.toLowerCase())} here.</p>`;
    else if (['buyer', 'supplier', 'signer'].includes(route.role))
      note = `<p class="rc-note">This wallet isn’t the ${esc(r.name.toLowerCase())} on this escrow${label ? `; it’s a ${esc(label.toLowerCase())}` : ''}. You can look; signing needs the right wallet.</p>`;
  }
  const nav = r.nav
    .map(([page, label, soon, icon]) => {
      const ic = ICONS[icon] ?? '';
      if (soon) return `<span class="soon">${ic}${esc(label)}</span>`;
      const on = (route.page === 'send' ? 'transfers' : route.page || '') === page;
      return `<a href="#/${route.role}${page ? '/' + page : ''}" class="${on ? 'on' : ''}"${on ? ' aria-current="page"' : ''}>${ic}${esc(label)}</a>`;
    })
    .join('');
  return `
  <aside class="rc">
    <div class="rc-h"><span class="av">${esc(r.name[0])}</span><div><b>${esc(r.name)}</b><span class="mono">${esc(who)}${w.address && route.role !== 'judge' ? `<button type="button" class="rc-copy" data-act="copy-addr" aria-label="Copy your wallet address" title="Copy your wallet address">${ICONS.copy}</button>` : ''}</span></div></div>
    ${note}
    <nav aria-label="${esc(r.name)}">${nav}</nav>
    <div class="rc-esc"><a href="${esc(state.explorer)}/contract/${esc(state.escrow)}" target="_blank" rel="noopener">${state.escrow === state.demoEscrow ? 'Demo escrow' : 'Escrow'} <span class="mono">${esc(short(state.escrow))}</span> ↗</a><a class="rc-switch" href="#/${route.role}/escrows">Switch or start one</a></div>
  </aside>`;
}

function guide(state, role) {
  const r = ROLES[role];
  const open = !state.guideHidden;
  const label = open ? 'Hide the guide' : 'Show the guide';
  return `
  <section class="guide${open ? ' open' : ''}">
    <div class="g-h"><b>${esc(r.name)}</b><span>${esc(r.line)}</span><button type="button" class="g-plus" data-act="guide" aria-expanded="${open}" aria-controls="guide-steps" aria-label="${label}" title="${label}"></button></div>
    <div class="g-b" id="guide-steps"><div><ol>${r.guide.map(([t, d]) => `<li><b>${esc(t)}</b><span>${esc(d)}</span></li>`).join('')}</ol></div></div>
  </section>`;
}

/** Anyone can start an escrow with their own code or their own token. Say so on every page. */
function foreign(state) {
  const info = state.escrowInfo?.id === state.escrow ? state.escrowInfo : null;
  const says = info?.template === false ? 'This isn’t the Clear to Pay contract. Don’t sign anything here.' : info && state.token && state.token !== TESTNET.usdc ? 'The money in this escrow isn’t Circle USDC. It may be worth nothing.' : '';
  return says ? `<div class="flash bad" role="alert"><b>Careful.</b> ${esc(says)}</div>` : '';
}

export function shell(state, route, content) {
  const w = state.wallet;
  const flash = state.flash ? `<div class="flash ${esc(state.flash.kind)}" role="status">${esc(state.flash.text)}${state.flash.href ? ` <a href="${esc(state.flash.href)}" target="_blank" rel="noopener">${esc(state.flash.hrefText ?? 'Open')} ↗</a>` : ''}<button type="button" class="link" data-act="flash-x" aria-label="Dismiss">×</button></div>` : '';
  // What an invited counter sees: only the count. No roles, no menus.
  if (route.page === 'touch') {
    return `<div class="wrap bare"><header class="bar"><span class="brand"><i class="flag"></i>Clear to Pay</span><span class="hint">Testnet</span></header>${flash}<main class="main">${content}</main></div>`;
  }
  return `
  <div class="wrap">
    <header class="bar">
      <a class="brand" href="/"><i class="flag"></i>Clear to Pay</a>
      ${escrowMenu(state)}
      <nav class="tabs" aria-label="Roles">${tabs(route.role)}</nav>
      ${walletButton(w)}
    </header>
    ${foreign(state)}<div class="banner"><b>${isSample(state) ? 'You’re looking at a demo.' : state.escrow === state.demoEscrow ? 'Demo escrow' : 'Testnet escrow'}</b> ${isSample(state) ? 'These are sample orders, not yours, and the money is test USDC.' : state.escrow === state.demoEscrow ? 'Test accounts and test USDC. Nothing here is real money.' : state.wallet.address && state.wallet.address === state.admin ? 'Your own escrow on testnet, from the Clear to Pay template.' : 'Started by another buyer, on testnet.'} <a href="#/buyer/escrows">${state.escrow === state.demoEscrow ? 'Start your own escrow →' : 'Switch →'}</a></div>
    ${flash}
    ${guide(state, route.role)}
    <div class="body">
      ${roleCard(state, route)}
      <main class="main">${content}</main>
    </div>
  </div>`;
}
