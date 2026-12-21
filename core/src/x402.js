// Buying a pre-clear over x402: the client side, for any agent with a small spending wallet.
// The wallet signs one USDC transfer authorization per request; the facilitator settles it.
// A per-call cap is enforced here, before anything is signed: the seller's price can't exceed it.
import { x402Client, wrapFetchWithPayment, decodePaymentResponseHeader } from '@x402/fetch';
import { createEd25519Signer } from '@x402/stellar';
import { ExactStellarScheme } from '@x402/stellar/exact/client';
import { TESTNET } from './escrow.js';

const UNITS = 10_000_000; // USDC has 7 decimals

/**
 * Buys one pre-clear. `secret` is the spending wallet's S… key (testnet, hot wallet only).
 * Returns { answer, paid_usdc, settlement: { transaction, payer } }.
 */
export async function buyPreclear({ url = TESTNET.preclearUrl, order, escrow = null, invoice = null, secret, maxUsdc = 0.05, asset = TESTNET.usdc, payTo, rpcUrl = TESTNET.rpcUrl, fetchFn = globalThis.fetch }) {
  if (!secret) throw new Error('no spending wallet: set its secret first');
  const cap = Math.round(Number(maxUsdc) * UNITS);
  // Who may be paid: our own endpoint is paid only to our earnings wallet. For another seller,
  // pass its address as `payTo`; without one, any recipient is accepted but the asset, the network
  // and the cap still hold.
  const expectPayTo = payTo ?? (url === TESTNET.preclearUrl ? TESTNET.earnAddress : null);
  let price = null;
  const client = new x402Client((_version, accepts) => {
    // Every term is checked before anything is signed: testnet, USDC, the recipient, and an
    // amount above zero and within the cap. A bad first option can't hide a good second one.
    const why = (a) =>
      a.network !== 'stellar:testnet'
        ? `network ${a.network}`
        : a.asset !== asset
          ? `asset ${a.asset}`
          : expectPayTo && a.payTo !== expectPayTo
            ? `recipient ${a.payTo}`
            : !(Number(a.amount) > 0)
              ? 'a zero amount'
              : Number(a.amount) > cap
                ? `${Number(a.amount) / UNITS} USDC, over the spending cap of ${maxUsdc}`
                : null;
    const ok = accepts.filter((a) => !why(a));
    if (!ok.length) throw new Error(`refused to pay: ${accepts.map(why).join('; ')}`);
    price = Number(ok[0].amount);
    return ok[0];
  }).register('stellar:*', new ExactStellarScheme(createEd25519Signer(secret, 'stellar:testnet'), { url: rpcUrl }));
  const pay = wrapFetchWithPayment(fetchFn, client);
  const q = new URL(url);
  q.searchParams.set('order', String(order));
  if (escrow) q.searchParams.set('escrow', escrow);
  if (invoice) q.searchParams.set('invoice', invoice);
  const res = await pay(q.toString(), { method: 'GET' });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `pre-clear failed with HTTP ${res.status}`);
  const header = res.headers.get('PAYMENT-RESPONSE') || res.headers.get('X-PAYMENT-RESPONSE');
  const settlement = header ? decodePaymentResponseHeader(header) : null;
  return { answer: body, paid_usdc: price != null ? (price / UNITS).toFixed(2) : null, settlement: settlement ? { transaction: settlement.transaction, payer: settlement.payer, success: settlement.success } : null };
}
