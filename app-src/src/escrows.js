// Escrows: open one by address, start your own from the template, set up the people on it.
import { esc, short, store } from './util.js';
import { CAST } from './people.js';

const KEY = 'ctp.stellar.escrows.v1';
export const myEscrows = () => store.get(KEY, []);
export function rememberEscrow(id, label) {
  const list = myEscrows().filter((e) => e.id !== id);
  list.unshift({ id, label, at: Date.now() });
  store.set(KEY, list.slice(0, 12));
}
export const shareLink = (id) => `${location.origin}/app/?escrow=${id}`;

function current(state) {
  const c = state.escrowInfo ?? {};
  const code =
    c.template === true
      ? '<span class="st ok">Runs the Clear to Pay template</span>'
      : c.template === false
        ? '<span class="st hold">Different code: not a Clear to Pay escrow</span>'
        : '<span class="hint">checking its code…</span>';
  return `
  <section class="rsec act">
    <div class="rsec-h"><h2>Open now${state.escrow === state.demoEscrow ? ' <span class="h2t">Demo escrow</span>' : ''}</h2>${code}</div>
    <ul class="rw">
      <li><span>Escrow</span><b class="mono">${esc(state.escrow)}</b></li>
      <li><span>Buyer</span><b class="mono">${esc(c.admin ? short(c.admin) : '…')}</b>${state.wallet.address && c.admin === state.wallet.address ? '<em>this wallet</em>' : ''}</li>
      <li><span>Orders</span><b>${state.orders.length}</b></li>
    </ul>
    <div class="acts"><button type="button" class="btn line sm" data-act="copy-link">Copy share link</button><span class="hint">Send it to your supplier and counters so they open this escrow.</span></div>
  </section>`;
}

function switcher(state) {
  const mine = myEscrows();
  const rows = [{ id: state.demoEscrow, label: 'Demo escrow' }, ...mine.filter((e) => e.id !== state.demoEscrow)]
    .map(
      (e) => `<li><b>${esc(e.label)}</b><span class="mono">${esc(short(e.id))}</span>${
        e.id === state.escrow ? '<span class="tag">open</span>' : `<button type="button" class="link" data-act="switch-escrow" data-id="${esc(e.id)}">Open</button>`
      }</li>`,
    )
    .join('');
  return `
  <section class="rsec act">
    <div class="rsec-h"><h2>Switch escrow</h2></div>
    <ul class="elist">${rows}</ul>
    <label class="fld"><span>Open another by its address</span>
      <span class="inline"><input id="esc-open" data-in="esc-open" class="mono" spellcheck="false" autocomplete="off" placeholder="C…" value="${esc(state.inputs['esc-open'] ?? '')}"><button type="button" class="btn line" data-act="open-escrow">Open</button></span>
    </label>
  </section>`;
}

function start(state) {
  const w = state.wallet;
  const busy = state.busy === 'deploy';
  const n = state.notes.deploy;
  const gate = !w.address ? 'Connect your Varial wallet: it becomes the buyer of the new escrow.' : !w.onTestnet ? 'Switch Varial to Testnet first.' : '';
  return `
  <section class="rsec act">
    <div class="rsec-h"><h2>Start your own</h2><span class="hint">One signature</span></div>
    <p class="mute">A new escrow from the same code as this one, holding USDC, with your wallet as its buyer. You then list your counters, your agent and your suppliers.</p>
    <label class="fld"><span>Name it (only in this browser)</span><input id="esc-label" data-in="esc-label" placeholder="Lagos Foods purchasing" value="${esc(state.inputs['esc-label'] ?? '')}"></label>
    ${n ? `<p class="dry ${n.kind}"><span>${n.kind === 'ok' ? '✓' : '!'}</span>${esc(n.text)}</p>` : ''}
    ${gate ? `<p class="aside warn">${esc(gate)}</p>` : ''}
    <div class="acts end"><button type="button" class="btn pri" data-act="deploy-escrow" ${!gate && !busy ? '' : 'disabled'}>${busy ? 'Waiting for Varial…' : 'Start my escrow'}</button></div>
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
    <label class="fld"><span>Receiver · counts deliveries at your gate</span><input id="su-receiver" data-in="su-receiver" class="mono" placeholder="G…" value="${v('su-receiver')}"><small>Whoever pays never confirms their own delivery: use a second account, not this wallet.</small></label>
    <label class="fld"><span>Approver · optional second count</span><input id="su-approver" data-in="su-approver" class="mono" placeholder="G…" value="${v('su-approver')}"></label>
    <label class="fld"><span>Agent · submits invoices and asks to pay</span><input id="su-agent" data-in="su-agent" class="mono" placeholder="G…" value="${v('su-agent')}"><small>Run the Clear to Pay agent with this escrow’s address, or name your own. Suppliers can always get paid themselves once every check passes.</small></label>
    <label class="fld"><span>Supplier · gets paid to its own account</span><input id="su-supplier" data-in="su-supplier" class="mono" placeholder="G…" value="${v('su-supplier')}"></label>
    <div class="acts"><button type="button" class="link" data-act="setup-example">Use the demo cast</button></div>
    ${n ? `<p class="dry ${n.kind}"><span>${n.kind === 'ok' ? '✓' : '!'}</span>${esc(n.text)}</p>` : ''}
    <div class="acts end"><button type="button" class="btn pri" data-act="setup-escrow" ${busy ? 'disabled' : ''}>${busy ? 'Waiting for Varial…' : 'List them'}</button></div>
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
