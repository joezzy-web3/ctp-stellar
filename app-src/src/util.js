// Small helpers shared by every page. Everything from the chain or the user is escaped.
import { StrKey } from '@stellar/stellar-sdk';
import { unitsToUsdc } from '@ctp/core';

/** A wallet address (G…). */
export const isG = (a) => StrKey.isValidEd25519PublicKey(String(a ?? '').trim());
/** Someone who can count: a wallet (G…) or a fingerprint account (C…). */
export const isCounter = (a) => isG(a) || StrKey.isValidContract(String(a ?? '').trim());

export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export const short = (a) => (a ? `${a.slice(0, 4)}…${a.slice(-4)}` : '—');
export const usdc = (u) => unitsToUsdc(u ?? '0');
export const USDC_ICON = '<img src="/assets/usdc.svg" alt="" class="tok">';

const TICK = '<svg class="tick" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" pathLength="1"/></svg>';

/** Where a signing button is: asking, waiting on the signature, or done. Done means Stellar confirmed it. */
export const signStage = (state, key) => (state.done === key ? 'done' : state.busy === key ? 'busy' : 'ask');

/** A button that signs. `attrs` is markup from our own code; every word is escaped. */
export function signButton({ name, stage, attrs, ask, busy, done, ok = true, cls = 'pri' }) {
  const words = stage === 'done' ? `${TICK}${esc(done)}` : stage === 'busy' ? `<i class="spin" aria-hidden="true"></i>${esc(busy)}` : esc(ask);
  return `<button type="button" class="btn ${cls} sign ${stage}" ${attrs} data-stage="${esc(name)}:${stage}" ${ok && stage === 'ask' ? '' : 'disabled'}><span>${words}</span></button>`;
}

/** A title as a counter sees it: older titles end their items in "x10", which would give the count away. */
export const blindTitle = (t) => String(t ?? '').replace(/\s+x\d+(?=\s*(,|…|$))/gi, '').trim();

/** localStorage can be missing or throw (private modes, embeds): never let that break the page. */
export const store = {
  get(k, fallback = null) {
    try {
      const v = localStorage.getItem(k);
      return v == null ? fallback : JSON.parse(v);
    } catch {
      return fallback;
    }
  },
  set(k, v) {
    try {
      localStorage.setItem(k, JSON.stringify(v));
    } catch {
      /* keep working without saving */
    }
  },
  del(k) {
    try {
      localStorage.removeItem(k);
    } catch {
      /* nothing to do */
    }
  },
};

/**
 * True while a visitor looks at the demo escrow and nothing on it is theirs: no wallet connected,
 * or a wallet no order names. The pages then call these sample orders, so nobody takes them for
 * their own.
 */
export function isSample(state) {
  if (state.escrow !== state.demoEscrow) return false;
  const me = state.wallet.address;
  if (me && state.updatedAt === null) return false; // not known yet
  return !me || !(me === state.admin || state.orders.some((o) => [o.supplier, o.receiver, o.approver, o.rep, o.agent, o.referee].includes(me)));
}

/**
 * Where an order stands, in a list. Normal states are quiet words; the coloured badge is kept for
 * what needs someone: `you` (your move) and `bad` (something is wrong). When every row wears one,
 * none of them says anything.
 */
export const rowStatus = (text, kind) => `<span class="st ${['you', 'bad'].includes(kind) ? kind : 'quiet'}">${esc(text)}</span>`;

/** On a phone the guide would fill the first screen, so it starts shut there. Your own choice is kept. */
export const guideStartsShut = (win = globalThis) => Boolean(win.matchMedia?.('(max-width:640px)').matches);
