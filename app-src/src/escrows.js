// Escrows: open one by address, start your own from the template, set up the people on it.
import { esc, short, store } from './util.js';
import { CAST } from './people.js';
import { ICONS } from './icons.js';

// Each wallet keeps its own list of escrows (started or opened while connected), with names.
const key = (addr) => `ctp.stellar.escrows.v1.${addr || 'anon'}`;
export const myEscrows = (addr) => store.get(key(addr), []);
export function rememberEscrow(addr, id, label) {
  const list = myEscrows(addr);
  const had = list.find((e) => e.id === id);
  const next = [{ id, label: label || had?.label || 'My escrow', at: Date.now() }, ...list.filter((e) => e.id !== id)];
  store.set(key(addr), next.slice(0, 20));
}
export function renameEscrow(addr, id, label) {
  store.set(key(addr), myEscrows(addr).map((e) => (e.id === id ? { ...e, label } : e)));
}
export function forgetEscrow(addr, id) {
  store.set(key(addr), myEscrows(addr).filter((e) => e.id !== id));
}
/** The name shown for an escrow: the demo's, or this wallet's name for it. */
export function labelOf(state, id) {
  if (id === state.demoEscrow) return 'Demo';
  return myEscrows(state.wallet.address).find((e) => e.id === id)?.label ?? `${id.slice(0, 4)}…${id.slice(-4)}`;
}
/** Demo first, then this wallet's escrows. */
export function escrowList(state) {
  return [{ id: state.demoEscrow, label: 'Demo', demo: true }, ...myEscrows(state.wallet.address).filter((e) => e.id !== state.demoEscrow)];
}
export const shareLink = (id) => `${location.origin}/app/?escrow=${id}`;

function current(state) {
  const c = state.escrowInfo ?? {};
  const code =
    c.template === true
      ? '<span class="st ok">Runs the Clear to Pay template</span>'
      : c.template === false
        ? '<span class="st hold">Different code: not a Clear to Pay escrow</span>'
        : c.template === null && c.checked
          ? '<span class="hint">Couldn\'t read its code, refresh to retry</span>'
          : '<span class="hint">checking its code…</span>';
  return `
  <section class="rsec act">
    <div class="rsec-h"><h2>Open now <span class="h2t">${esc(labelOf(state, state.escrow))}</span></h2>${code}</div>
    <ul class="rw">
      <li><span>Escrow</span><b class="mono">${esc(state.escrow)}</b></li>
      <li><span>Buyer</span><b class="mono">${esc(c.admin ? short(c.admin) : '…')}</b>${state.wallet.address && c.admin === state.wallet.address ? '<em>this wallet</em>' : ''}</li>
      <li><span>Orders</span><b>${state.orders.length}</b></li>
    </ul>
    <div class="acts"><button type="button" class="btn line sm" data-act="copy-link">Copy share link</button><span class="hint">Send it to your supplier and counters so they open this escrow.</span></div>
  </section>`;
}

function switcher(state) {
  const rows = escrowList(state)
    .map((e) => {
      const open = e.id === state.escrow;
      if (state.renaming === e.id) {
        return `<li><span class="inline"><input id="esc-rename" data-in="esc-rename" value="${esc(state.inputs['esc-rename'] ?? e.label)}"><button type="button" class="btn line sm" data-act="rename-save" data-id="${esc(e.id)}">Save</button></span><span></span><button type="button" class="link" data-act="rename-cancel">Cancel</button></li>`;
      }
      if (state.removing === e.id && !e.demo) {
        return `<li class="erm" role="group" aria-label="Remove ${esc(e.label)}"><b>Remove “${esc(e.label)}” from this list?</b><p>The escrow and any money in it stay on Stellar. Save its address first: you’ll need it to open this escrow again.</p><code class="mono">${esc(e.id)}</code><span class="eacts"><button type="button" class="btn line sm" data-act="copy-escrow" data-id="${esc(e.id)}">${ICONS.copy}${state.copiedEscrow === e.id ? 'Copied' : 'Copy address'}</button><button type="button" class="btn line sm" data-act="forget-cancel">Cancel</button><button type="button" class="btn sm del" data-act="forget-escrow" data-id="${esc(e.id)}">Remove</button></span></li>`;
      }
      return `<li><b>${esc(e.label)}</b><span class="mono">${esc(short(e.id))}</span><span class="eacts">${
        e.demo ? '' : `<button type="button" class="eic" data-act="rename" data-id="${esc(e.id)}" aria-label="Rename ${esc(e.label)}" title="Rename">${ICONS.edit}</button><button type="button" class="eic red" data-act="forget-ask" data-id="${esc(e.id)}" aria-label="Remove ${esc(e.label)}" title="Remove">${ICONS.trash}</button>`
      }${open ? '<span class="tag">open</span>' : `<button type="button" class="link" data-act="switch-escrow" data-id="${esc(e.id)}">Open</button>`}</span></li>`;
    })
    .join('');
  return `
  <section class="rsec act">
    <div class="rsec-h"><h2>${state.wallet.address ? 'This wallet’s escrows' : 'Escrows'}</h2><span class="hint">${state.wallet.address ? 'Kept in this browser for this wallet' : 'Connect a wallet to keep its own list'}</span></div>
    <ul class="elist">${rows}</ul>
    <label class="fld"><span>Open another by its address</span>
      <span class="inline"><input id="esc-open" data-in="esc-open" class="mono" spellcheck="false" autocomplete="off" placeholder="C…" value="${esc(state.inputs['esc-open'] ?? '')}"><button type="button" class="btn line" data-act="open-escrow">Open</button></span>
    </label>
  </section>`;
}

/** The top-bar menu: escrows for this wallet, a check on the open one, and the way to manage them. */
export function escrowMenu(state) {
  const items = escrowList(state)
    .map((e) => `<button type="button" class="em-item" data-act="switch-escrow" data-id="${esc(e.id)}"><b>${esc(e.label)}</b><span class="mono">${e.demo ? 'test accounts' : esc(short(e.id))}</span>${e.id === state.escrow ? '<i>✓</i>' : '<i></i>'}</button>`)
    .join('');
  return `
  <div class="em">
    <button type="button" class="em-btn" data-act="menu" aria-expanded="${state.menuOpen ? 'true' : 'false'}">${esc(labelOf(state, state.escrow))} <span aria-hidden="true">▾</span></button>
    ${state.menuOpen ? `<div class="em-pop" role="menu"><span class="em-h">Escrows</span>${items}<a class="em-manage" href="#/buyer/escrows" data-act="menu-close">Start, open or rename <span>→</span></a></div>` : ''}
  </div>`;
}

function start(state) {
  const w = state.wallet;
  const busy = state.busy === 'deploy';
  const n = state.notes.deploy;
  const gate = !w.address ? 'Connect your wallet: it becomes the buyer of the new escrow.' : !w.onTestnet ? 'Switch your wallet to Testnet first.' : '';
  return `
  <section class="rsec act">
    <div class="rsec-h"><h2>Start your own</h2><span class="hint">One signature</span></div>
    <p class="mute">A new escrow from the same code as this one, holding USDC, with your wallet as its buyer. You then list your counters, your agent and your suppliers.</p>
    <label class="fld"><span>Name it (only in this browser)</span><input id="esc-label" data-in="esc-label" placeholder="Lagos Foods purchasing" value="${esc(state.inputs['esc-label'] ?? '')}"></label>
    ${n ? `<p class="dry ${n.kind}"><span>${n.kind === 'ok' ? '✓' : '!'}</span>${esc(n.text)}</p>` : ''}
    ${gate ? `<p class="aside warn">${esc(gate)}</p>` : ''}
    <div class="acts end"><button type="button" class="btn pri" data-act="deploy-escrow" ${!gate && !busy ? '' : 'disabled'}>${busy ? 'Waiting for your wallet…' : 'Start my escrow'}</button></div>
  </section>`;
}

function setupCard(state) {
  const c = state.escrowInfo ?? {};
  if (!state.wallet.address || c.admin !== state.wallet.address) return '';
  const v = (k, d = '') => esc(state.inputs[k] ?? d);
  const busy = state.busy === 'setup';
  const n = state.notes.setup;
  return `
  <section class="rsec act" id="setup">
    <div class="rsec-h"><h2>Set up your escrow</h2><span class="hint">You’re its buyer</span></div>
    <label class="fld"><span>Receiver · counts deliveries at your gate</span><input id="su-receiver" data-in="su-receiver" class="mono" placeholder="G… or C…" value="${v('su-receiver')}"><small>Whoever pays never confirms their own delivery: use a second account, not this wallet.</small></label>
    <label class="fld"><span>Approver · optional second count</span><input id="su-approver" data-in="su-approver" class="mono" placeholder="G… or C…" value="${v('su-approver')}"></label>
    <label class="fld"><span>Agent · submits invoices and asks to pay</span><input id="su-agent" data-in="su-agent" class="mono" placeholder="G…" value="${v('su-agent')}"><small>Run the Clear to Pay agent with this escrow’s address, or name your own. Suppliers can always get paid themselves once every check passes.</small></label>
    <label class="fld"><span>Supplier · gets paid to its own account</span><input id="su-supplier" data-in="su-supplier" class="mono" placeholder="G…" value="${v('su-supplier')}"></label>
    <div class="acts"><button type="button" class="link" data-act="setup-example">Use the demo cast</button></div>
    ${n ? `<p class="dry ${n.kind}"><span>${n.kind === 'ok' ? '✓' : '!'}</span>${esc(n.text)}</p>` : ''}
    <div class="acts end"><button type="button" class="btn pri" data-act="setup-escrow" ${busy ? 'disabled' : ''}>${busy ? 'Waiting for your wallet…' : 'List them'}</button></div>
  </section>`;
}

export const SETUP_EXAMPLE = { 'su-receiver': CAST.receiver, 'su-approver': CAST.approver, 'su-agent': CAST.agent, 'su-supplier': CAST.supplier };

export function escrowsPage(state) {
  return `
  <header class="top"><h1>Escrows</h1><span class="hint">Anyone can start one from the same code. One escrow per buyer.</span></header>
  ${current(state)}
  ${setupCard(state)}
  ${start(state)}
  ${switcher(state)}`;
}
