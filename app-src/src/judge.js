// Judge mode: one button plays a whole order on testnet, with its own cast and escrow.
import { esc, short } from './util.js';

const icon = (s) => (s.kind === 'attack' ? (s.ok ? '⛨' : '!') : s.kind === 'x402' ? '$' : s.kind === 'wait' || s.kind === 'note' ? '…' : s.ok ? '✓' : '!');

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
    ? `<section class="tour-done">
        <b>${t.result.paid ? 'Paid, and every cheat refused' : 'The tour ended held'}</b>
        <span>${refused} of ${attacks.length} attacks refused · ${t.result.links.length} transactions · escrow <a class="mono" href="${esc(x)}/contract/${esc(t.result.escrow)}" target="_blank" rel="noopener">${esc(short(t.result.escrow))} ↗</a></span>
      </section>`
    : '';
  const err = t.error ? `<p class="ferr" role="alert"><span>!</span>${esc(t.error)}</p>` : '';
  return `
  <section class="card form">
    <div class="form-h"><h1>Judge mode</h1>${t.started ? `<span class="hint mono">${t.elapsed ?? 0} s</span>` : ''}</div>
    <p class="lede">One button plays a whole order on Stellar testnet: a fresh cast, its own test dollar, its own escrow from the live escrow’s code. The agent can be fooled; the money still doesn’t move.</p>
    <div class="acts">
      <button type="button" class="btn gold tour-btn" data-act="tour" ${t.running ? 'disabled' : ''}>${t.running ? 'Running on testnet…' : t.result || t.error ? 'Run it again' : 'Run the whole tour'}</button>
      <span class="hint">About 2 minutes. No wallet needed; nothing of yours is touched.</span>
    </div>
    ${err}
    ${t.steps.length ? `<ol class="tour">${steps}</ol>` : ''}
    ${done}
  </section>`;
}
