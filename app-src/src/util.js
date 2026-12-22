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
