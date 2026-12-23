// Judge mode: one button plays a whole order on testnet, with its own cast and escrow.
import { canTouch } from './touch.js';
import { esc, short, signButton } from './util.js';

/** How many bags this run delivers: enough to need counting, few enough to count at a glance. */
export const bagsToCount = () => 7 + Math.floor(Math.random() * 6);

/** The delivery, drawn. It never says how many: that's the judge's job. */
export function pile(n) {
  const per = 4;
  const bag = (i) => {
    const row = Math.floor(i / per);
    const x = 10 + (i % per) * 74 + (row % 2) * 14;
    const y = 10 + row * 68;
    const tilt = ((i * 37) % 7) - 3;
    return `<g role="img" aria-label="bag" transform="translate(${x} ${y}) rotate(${tilt} 30 30)"><path d="M12 14C2 26 2 48 10 56c10 5 30 5 40 0 8-8 8-30-2-42z" fill="#F6EFDD" stroke="#10264A" stroke-width="2"/><path d="M18 14 12 4c6 3 9 1 12-1 3 3 9 3 12 0 3 2 6 4 12 1l-6 10z" fill="#E3B23C" stroke="#10264A" stroke-width="2" stroke-linejoin="round"/><path d="M20 34h20M23 41h14" stroke="#16289A" stroke-width="2.4" stroke-linecap="round"/></g>`;
  };
  return `<svg class="pile" viewBox="0 0 326 ${14 + Math.ceil(n / per) * 68}" role="group" aria-label="The delivery">${Array.from({ length: n }, (_, i) => bag(i)).join('')}</svg>`;
}

/** The judge's turn, in the middle of the tour. */
function askCard(state) {
  const a = state.tour.ask;
  if (!a) return '';
  const note = a.note ? `<p class="dry warn"><span>!</span>${esc(a.note)}</p>` : '';
  const btn = (ask, done) => signButton({ name: `tour-${a.kind}`, stage: a.confirmed ? 'done' : a.busy ? 'busy' : 'ask', attrs: 'data-act="tour-answer"', ask, busy: 'Waiting for your touch…', done });
  const body =
    a.kind === 'count'
      ? `<h2>Your turn: count the bags</h2>
    ${pile(state.tour.bags)}
    <label class="fld"><span>How many bags arrived?</span><input id="tour-qty" data-in="tour-qty" inputmode="numeric" class="num" placeholder="0" autocomplete="off" value="${esc(state.inputs['tour-qty'] ?? '')}" ${a.busy ? 'disabled' : ''}><small>Count right and the supplier gets paid. Count wrong and see what the contract does.</small></label>
    ${btn('Seal with fingerprint', 'Sealed')}`
      : `<h2>Both counts are sealed</h2>
    <p class="mute">You sealed <b>${esc(a.qty)}</b>. The supplier’s rep has unsealed theirs. Touch once more to open yours.</p>
    ${btn('Unseal with fingerprint', 'Unsealed')}`;
  return `<section class="tour-ask" id="tour-ask">${body}${note}<button type="button" class="link" data-act="tour-stop" ${a.busy ? 'disabled' : ''}>Stop the tour</button></section>`;
}

const icon = (s) => (s.kind === 'attack' ? (s.ok ? '⛨' : '!') : s.kind === 'held' ? '✕' : s.kind === 'x402' ? '$' : s.kind === 'wait' || s.kind === 'note' ? '…' : s.ok ? '✓' : '!');

export function judgePage(state) {
  const t = state.tour;
  const x = state.explorer;
  const steps = t.steps
    .map(
      (s) => `
    <li class="ts ${s.kind}${s.ok ? '' : ' bad'}">
      <span class="ti">${icon(s)}</span>
      <div><b>${esc(s.title)}</b><span>${esc(s.text)}${s.code ? ` <span class="mono">#${s.code}</span>` : ''}</span></div>
      ${s.tx ? `<a class="mono" href="${esc(x)}/tx/${esc(s.tx)}" target="_blank" rel="noopener">${esc(s.tx.slice(0, 8))} ↗</a>` : s.kind === 'attack' ? '<span class="tag">nothing sent</span>' : '<span></span>'}
    </li>`,
    )
    .join('');
  const attacks = t.steps.filter((s) => s.kind === 'attack');
  const refused = attacks.filter((s) => s.ok).length;
  const done = t.result
    ? `<section class="tour-done${t.result.paid ? '' : ' held'}">
        <b>${t.result.paid ? 'Paid, and every cheat refused' : t.result.counted != null ? `You counted ${t.result.counted}, the rep counted ${t.result.there}. The money stayed put.` : 'The tour ended held'}</b>
        <span>${refused} of ${attacks.length} attacks refused · ${t.result.links.length} transactions · escrow <a class="mono" href="${esc(x)}/contract/${esc(t.result.escrow)}" target="_blank" rel="noopener">${esc(short(t.result.escrow))} ↗</a></span>
      </section>`
    : '';
  const err = t.error ? `<p class="ferr" role="alert"><span>!</span>${esc(t.error)}</p>` : '';
  return `
  <section class="card form">
    <div class="form-h"><h1>Judge mode</h1>${t.started ? `<span class="hint mono">${t.elapsed ?? 0} s</span>` : ''}</div>
    <p class="lede">One button plays a whole order on Stellar testnet: a fresh cast, its own test dollar, its own escrow from the live escrow’s code. Seven tries to steal the money, and the contract refuses each one.</p>
    <div class="acts">
      <button type="button" class="btn gold tour-btn" data-act="tour" ${t.running ? 'disabled' : ''}>${t.running ? (t.touch && !t.steps.length ? 'Setting up your account…' : t.ask ? 'Your turn' : 'Running on testnet…') : t.result || t.error ? 'Run it again' : 'Run the whole tour'}</button>
      ${canTouch() && !t.running ? '<button type="button" class="btn line tour-touch" data-act="tour-touch">Run it with my fingerprint</button>' : ''}
      <span class="hint">About 2 minutes. No wallet needed; nothing of yours is touched.</span>
    </div>
    ${err}
    ${askCard(state)}
    ${t.steps.length ? `<ol class="tour">${steps}</ol>` : ''}
    ${done}
  </section>`;
}
