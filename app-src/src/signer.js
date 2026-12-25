// Delivery signer: seal a blind count, then unseal it once both gate counters have sealed.
// The number and its salt stay in this browser (and in a file you download) until you unseal.
import { firstLoad, skeleton } from './skeleton.js';
import { ROLE } from '@ctp/core';
import { accordion } from './orderlist.js';
import { touchCard, touchStart } from './touch.js';
import { blindTitle, esc, short, signButton, signStage, store } from './util.js';

export const sealKey = (escrow, id, round, addr) => `ctp.stellar.seal.v1.${escrow}.${id}.${round}.${addr}`;

/** The role this address has on this order: 1 receiver, 2 approver, 3 rep, or null. */
export function roleOn(o, a) {
  if (!a) return null;
  if (o.receiver === a) return 1;
  if (o.approver === a) return 2;
  if (o.rep === a) return 3;
  return null;
}

const gateSealed = (o) => o.commits.some((c) => c.role === 1) && o.commits.some((c) => c.role === 3);

function stage(o, me, saved) {
  const committed = o.commits.some((c) => c.signer === me);
  const revealed = o.reveals.find((r) => r.signer === me);
  if (revealed) return { k: 'done', text: `Unsealed: ${revealed.qty}. The contract compares the counts.` };
  if (!committed) return { k: 'seal' };
  if (!gateSealed(o)) {
    const missing = o.commits.some((c) => c.role === 1) ? 'the supplier’s rep' : 'the receiver';
    return { k: 'wait', text: `Sealed. Waiting for ${missing} to seal before anyone unseals.${me === o.rep ? ' Keep the goods with you until then.' : ''}` };
  }
  return { k: saved ? 'unseal' : 'nosalt' };
}

export function countsPage(state, { bare = false } = {}) {
  const me = state.wallet.address;
  const open = state.orders.filter((o) => o.accepted && !o.paid && !o.refunded);
  const own = me ? open.filter((o) => roleOn(o, me)) : [];
  // The guide above already says how it works; an invited counter has no guide, so the line stays. It also
  // stands in for the guide while that is shut, as it is at first on a phone.
  const head = `<header class="top"><h1>My counts</h1>${bare || state.guideHidden ? '<span class="hint">Count what arrived. Nobody sees your number until both seals are in.</span>' : ''}</header>`;
  if (firstLoad(state)) return `${head}${me ? '' : touchStart(state)}${state.error ? '<section class="card empty">Can’t reach Stellar right now. This page keeps trying.</section>' : skeleton('cards')}`;
  if (!me) {
    const rows = open.map((o) => `<li><b>#${o.id}</b><span>${esc(blindTitle(o.title) || `Order ${o.id}`)}</span><span class="mono">receiver ${esc(short(o.receiver))} · rep ${esc(short(o.rep))}</span><span>${o.commits.length} sealed · ${o.reveals.length} unsealed</span></li>`).join('');
    return `${head}${touchStart(state)}${open.length ? `<section class="card"><ul class="olist">${rows}</ul></section>` : '<section class="card empty">No accepted orders waiting for counts.</section>'}`;
  }
  const mine = state.wallet.touch ? touchCard(state, own.length > 0) : '';
  if (!own.length) return `${head}${mine}<section class="card empty"><span>${state.wallet.touch ? 'No order to count yet.' : 'This wallet counts on no open order here.'}</span></section>`;
  const stageOf = (o) => stage(o, me, store.get(sealKey(state.escrow, o.id, o.recounts, me)));
  const render = (o) => {
      const role = roleOn(o, me);
      const saved = store.get(sealKey(state.escrow, o.id, o.recounts, me));
      const st = stage(o, me, saved);
      const waiting = state.wallet.touch ? 'Waiting for your touch…' : 'Waiting for your wallet…';
      const n = state.notes[`count-${o.id}`];
      const noteHtml = n ? `<p class="dry ${n.kind}"><span>${n.kind === 'ok' ? '✓' : '!'}</span>${esc(n.text)}</p>` : '';
      let body = '';
      if (st.k === 'seal') {
        body = `
        <label class="fld"><span>How many units arrived?</span>
          <input id="qty-${o.id}" data-in="qty-${o.id}" inputmode="numeric" class="num" placeholder="0" value="${esc(state.inputs[`qty-${o.id}`] ?? '')}">
          <small>Count what’s in front of you, not what the order says.</small>
        </label>
        <div class="acts end">${signButton({ name: `seal-${o.id}`, stage: signStage(state, `count-${o.id}`), attrs: `data-act="seal" data-order="${o.id}"`, ask: state.wallet.touch ? 'Seal with fingerprint' : 'Seal my count', busy: waiting, done: 'Sealed' })}</div>`;
      } else if (st.k === 'unseal') {
        body = `<p class="mute">Your sealed count: <b>${esc(saved.qty)}</b>. Both seals are in.</p>
        <div class="acts end"><button type="button" class="link" data-act="seal-file" data-order="${o.id}">Download my seal</button>${signButton({ name: `unseal-${o.id}`, stage: signStage(state, `count-${o.id}`), attrs: `data-act="unseal" data-order="${o.id}"`, ask: state.wallet.touch ? 'Unseal with fingerprint' : 'Unseal', busy: waiting, done: 'Unsealed' })}</div>`;
      } else if (st.k === 'nosalt') {
        body = `<p class="aside warn">Both seals are in, but this browser doesn’t have your seal. Load the seal file you downloaded.</p>
        <label class="file">Load my seal file <input type="file" data-seal-file="${o.id}"></label>`;
      } else if (st.k === 'wait') {
        body = `<p class="dry"><span>…</span>${esc(st.text)}</p>${saved ? `<div class="acts"><button type="button" class="link" data-act="seal-file" data-order="${o.id}">Download my seal</button><span class="hint">Keep it: you need it to unseal on another device.</span></div>` : ''}`;
      } else body = `<p class="dry ok"><span>✓</span>${esc(st.text)}</p>`;
      return `
    <section class="rsec act" id="order-${o.id}">
      <div class="rsec-h"><h2>Order #${o.id}${blindTitle(o.title) ? ` <span class="h2t">${esc(blindTitle(o.title))}</span>` : ''}</h2><span class="tag">${esc(ROLE[role])}</span></div>
      ${body}
      ${noteHtml}
    </section>`;
  };
  const WORDS = { seal: ['To count', 'you'], unseal: ['To unseal', 'you'], nosalt: ['Needs your seal', 'bad'], wait: ['Sealed'], done: ['Counted'] };
  const rowState = (o) => { const [text, kind] = WORDS[stageOf(o).k]; return { text, kind }; };
  const cards = accordion(state, 'counts', own, { blind: true, render, rowState, yours: (o) => ['seal', 'unseal', 'nosalt'].includes(stageOf(o).k) });
  return `${head}${mine}${cards}`;
}
