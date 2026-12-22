// Counting with a fingerprint: the small part that is always on the page. The kit loads on first use.
import { TESTNET, escrowCode } from '@ctp/core';
import { esc, short, store } from './util.js';

const KEY = 'ctp.stellar.touch.v1';
const isContract = (a) => /^C[A-Z2-7]{55}$/.test(String(a ?? ''));

/** Passkeys need a browser that has them and a secure page. */
export const canTouch = () => typeof PublicKeyCredential !== 'undefined' && globalThis.isSecureContext !== false;

/** The counting account made in this browser, or null. */
export const touchAccount = () => store.get(KEY)?.address ?? null;
export const touchInUse = () => (store.get(KEY)?.inUse ? touchAccount() : null);
export const useTouch = (on) => store.set(KEY, { ...store.get(KEY), inUse: on });

let loading;
function load() {
  loading ??= import('./touch-kit.js').then(({ createTouch }) => createTouch({ saved: store.get(KEY), save: (v) => store.set(KEY, { ...store.get(KEY), ...v }) }));
  loading.catch(() => (loading = null));
  return loading;
}

/** Loads the kit before it's needed: phones only allow the touch right after a tap. */
export const warmTouch = () => load().then((t) => t.warm()).catch(() => {});

/** Plain words for what phones say when a touch doesn't happen. */
export function touchError(e) {
  const m = `${e?.name ?? ''} ${e?.message ?? e} ${e?.cause?.name ?? ''} ${e?.cause?.message ?? ''}`;
  if (/NotAllowed|not allowed|timed out or was|cancel|abort/i.test(m)) return new Error('No touch was given, so nothing was sent. Tap the button to try again.');
  if (/NotSupported|not support|no available authenticator/i.test(m)) return new Error('This phone can’t make a passkey here. Set a screen lock, or use a wallet.');
  return e;
}
const plain = (p) => p.catch((e) => { throw touchError(e); });

export const createTouchAccount = () => plain(load().then((t) => t.create()));

/** Signs counts for a touch account, in place of the wallet signer. */
export const touchSigner = (escrow) => ({
  commitCount: (me, id, seal) => plain(load().then((t) => t.commitCount(escrow, me, id, seal))),
  revealCount: (me, id, qty, salt) => plain(load().then((t) => t.revealCount(escrow, me, id, qty, salt))),
});

/**
 * Only real counting accounts may be named as counters. Any other contract address (a token, an
 * escrow) could never sign a count, and the order would be stuck until its date.
 * Returns null when fine, or the reason.
 */
export async function badCounter(server, address, wasm = TESTNET.touchWasm) {
  if (!isContract(address)) return null;
  let code;
  try {
    code = await escrowCode(server, address);
  } catch {
    return 'Couldn’t find that counting account on Stellar. Check the address and try again.';
  }
  return code === wasm ? null : 'That C… address isn’t a fingerprint account, so it could never count.';
}

/** The link that opens the counting page on someone's phone. */
export const inviteLink = (escrow) => `${location.origin}/app/?escrow=${escrow}#/signer/touch`;

/** On the counting page, before anyone is connected: two ways in. */
export function touchStart(state) {
  const n = state.notes.touch;
  const busy = state.busy === 'touch';
  if (!canTouch()) return '<p class="aside">This browser has no fingerprint sign-in. Connect a wallet to count.</p>';
  const have = touchAccount();
  return `<section class="card touch">
    <span class="touch-i" aria-hidden="true">${FINGER}</span>
    <h2>Count with your fingerprint</h2>
    <p class="mute">Or your face or screen lock. No wallet, no app, no fees.</p>
    <button type="button" class="btn pri" data-act="${have ? 'touch-use' : 'touch-create'}" ${busy ? 'disabled' : ''}>${busy ? 'Setting up… about 15 seconds' : have ? 'Continue with fingerprint' : 'Set up with fingerprint'}</button>
    ${n ? `<p class="dry ${n.kind}"><span>!</span>${esc(n.text)}</p>` : ''}
    <button type="button" class="link" data-act="connect">I have a wallet</button>
  </section>`;
}

/** Once set up: the address to hand to whoever invited them. */
export function touchCard(state, named) {
  const a = state.wallet.address;
  return `<section class="card touch-me">
    <span class="touch-i sm" aria-hidden="true">${FINGER}</span>
    <div><b>Your counting account</b><span class="mono">${esc(short(a))}</span>
    ${named ? '' : '<p class="mute">Send this address to whoever invited you. Your order shows here once they name you on it.</p>'}</div>
    <div class="touch-b"><button type="button" class="btn ${named ? 'line' : 'pri'} sm" data-act="touch-share">Send my address</button><button type="button" class="link" data-act="touch-leave">Use a wallet</button></div>
  </section>`;
}

const FINGER = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M5.5 8.5a7.5 7.5 0 0 1 13 0M4.5 13c0-1 .1-1.8.4-2.5M19.3 10.5c.3 1.5.3 3.5 0 5.5M7.8 18.5c.8-2 .9-3.7.9-5.5a3.3 3.3 0 0 1 6.6 0c0 2.700-.3 5-1.1 7.200M12 13c0 3-.4 5.5-1.5 7.8M5.200 16.800c.3-.9.5-1.8.5-2.800"/></svg>';
