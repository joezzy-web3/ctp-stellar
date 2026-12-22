// Sending a supplier's USDC from Stellar to another chain, over Circle's CCTP.
// It starts after the escrow has paid: the money is the supplier's own, and only its key signs.
// USDC is burned on Stellar, Circle attests the burn, and Circle's Forwarding Service mints it on
// the other chain, so the supplier needs no gas there.
import { keccak_256 } from '@noble/hashes/sha3.js';
import { nativeToScVal } from '@stellar/stellar-sdk';
import { TESTNET, arg, createEscrow } from './escrow.js';

export const CCTP = {
  domain: 27,
  tokenMessenger: 'CDNG7HXAPBWICI2E3AUBP3YZWZELJLYSB6F5CC7WLDTLTHVM74SLRTHP',
  iris: 'https://iris-api-sandbox.circle.com',
  finality: 2000, // the standard transfer
  // "cctp-forward" and zeros: Circle's Forwarding Service submits the mint.
  forwardHook: `636374702d666f7277617264${'00'.repeat(20)}`,
};

/** Where a payout can go. All testnets, all EVM addresses. */
export const CHAINS = {
  base: { name: 'Base', network: 'Base Sepolia', domain: 6, explorer: 'https://sepolia.basescan.org' },
  ethereum: { name: 'Ethereum', network: 'Ethereum Sepolia', domain: 0, explorer: 'https://sepolia.etherscan.io' },
  arbitrum: { name: 'Arbitrum', network: 'Arbitrum Sepolia', domain: 3, explorer: 'https://sepolia.arbiscan.io' },
  avalanche: { name: 'Avalanche', network: 'Avalanche Fuji', domain: 1, explorer: 'https://testnet.snowtrace.io' },
  optimism: { name: 'OP', network: 'OP Sepolia', domain: 2, explorer: 'https://sepolia-optimism.etherscan.io' },
  polygon: { name: 'Polygon', network: 'Polygon Amoy', domain: 7, explorer: 'https://amoy.polygonscan.com' },
};

const hex = (b) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');

/** The address with its EIP-55 capitals, which carry a checksum. */
export function checksumAddress(a) {
  const low = a.slice(2).toLowerCase();
  const h = hex(keccak_256(new TextEncoder().encode(low)));
  return `0x${[...low].map((c, i) => (parseInt(h[i], 16) >= 8 ? c.toUpperCase() : c)).join('')}`;
}

/** Checks a destination. Returns { ok, address, why, warn }: `warn` when typos can't be ruled out. */
export function checkDestination(raw) {
  const a = String(raw ?? '').trim();
  if (!a) return { ok: false, why: 'Enter the address to receive on.' };
  if (/^[GCM][A-Z2-7]{55,}$/.test(a)) return { ok: false, why: 'That’s a Stellar address. This needs one from the other chain, starting 0x.' };
  if (!/^0x[0-9a-fA-F]{40}$/.test(a)) return { ok: false, why: 'That isn’t a full address: it should be 0x and 40 more characters.' };
  if (/^0x0{40}$/i.test(a) || /^0x0{36}dead$/i.test(a)) return { ok: false, why: 'Nobody owns that address. Money sent there is gone.' };
  const right = checksumAddress(a);
  const mixed = /[a-f]/.test(a.slice(2)) && /[A-F]/.test(a.slice(2));
  if (mixed && a !== right) return { ok: false, why: 'There’s a typo in that address: its built-in check fails. Copy it again.' };
  return { ok: true, address: right, warn: mixed ? null : 'This address has no typo check. Compare every character with your wallet.' };
}

/** USDC text to Stellar units (7 decimals). CCTP carries 6, so a 7th is refused, not dropped. */
export function toUnits(text) {
  const m = /^(\d{1,12})(?:\.(\d{1,6}))?$/.exec(String(text ?? '').trim());
  if (!m) throw new Error('Enter an amount in USDC with at most 6 decimals.');
  return BigInt(m[1]) * 10_000_000n + BigInt((m[2] ?? '').padEnd(7, '0'));
}

/** Circle's price for this transfer, and what arrives. Amounts are Stellar units. */
export async function quoteSendOut({ chain, amount, fetchFn = globalThis.fetch, now = Date.now }) {
  const c = CHAINS[chain];
  if (!c) throw new Error('Pick a chain from the list.');
  const units = BigInt(amount);
  if (units <= 0n || units % 10n) throw new Error('Enter an amount in USDC with at most 6 decimals.');
  const res = await fetchFn(`${CCTP.iris}/v2/burn/USDC/fees/${CCTP.domain}/${c.domain}?forward=true`);
  if (!res.ok) throw new Error('Circle didn’t give a price right now. Nothing was sent; try again.');
  const row = (await res.json())?.find?.((r) => r.finalityThreshold === CCTP.finality);
  const forward = row?.forwardFee?.med ?? row?.forwardFee?.medium;
  if (!Number.isInteger(forward) || forward < 0 || !(row.minimumFee >= 0)) throw new Error('Circle’s price came back in a shape we don’t know. Nothing was sent.');
  // The protocol fee is a rate in basis points; the delivery fee is flat, in 6-decimal units.
  const rate = (units * BigInt(Math.ceil(row.minimumFee * 100)) + 999_999n) / 1_000_000n;
  const fee = ((rate + 9n) / 10n) * 10n + BigInt(forward) * 10n;
  if (fee >= units) throw new Error(`Too small to send: Circle’s fee is about ${show(fee)} USDC.`);
  return { chain, amount: units, fee, receives: units - fee, at: now() };
}

/** A price older than a minute is asked for again before anyone signs. */
export const QUOTE_TTL_MS = 60_000;
export const quoteFresh = (q, now = Date.now()) => now - q.at < QUOTE_TTL_MS;

/** Units as text, never rounded up. */
export function show(units) {
  const six = BigInt(units) / 10n;
  const frac = String(six % 1_000_000n).padStart(6, '0').replace(/0{1,4}$/, '');
  return `${six / 1_000_000n}.${frac}`;
}

/** The burn's arguments, in the contract's order. */
export function burnArgs({ from, quote, to }) {
  const dest = checkDestination(to);
  if (!dest.ok) throw new Error(dest.why);
  return [
    arg.address(from),
    arg.i128(quote.amount),
    nativeToScVal(CHAINS[quote.chain].domain, { type: 'u32' }),
    arg.bytes32(dest.address.slice(2).toLowerCase().padStart(64, '0')),
    arg.address(TESTNET.usdc),
    arg.bytes32('00'.repeat(32)), // anyone may submit the mint; it can only go to the recipient
    arg.i128(quote.fee),
    nativeToScVal(CCTP.finality, { type: 'u32' }),
    arg.bytes32(CCTP.forwardHook),
  ];
}

/** The two signatures: allow Circle's contract to take exactly this amount, then burn it. */
export function createSendOut({ sign, server, ...net } = {}) {
  const usdc = createEscrow({ ...net, escrow: TESTNET.usdc, sign, server });
  const messenger = createEscrow({ ...net, escrow: CCTP.tokenMessenger, sign, server: usdc.server });
  return {
    balance: async (from) => BigInt(await usdc.read('balance', [arg.address(from)])),
    allowance: async (from) => BigInt(await usdc.read('allowance', [arg.address(from), arg.address(CCTP.tokenMessenger)])),
    async approve(from, quote) {
      const { sequence } = await usdc.server.getLatestLedger();
      // About an hour, for this amount only.
      return usdc.write('approve', [arg.address(from), arg.address(CCTP.tokenMessenger), arg.i128(quote.amount), nativeToScVal(sequence + 720, { type: 'u32' })], from);
    },
    async burn(from, quote, to, opt) {
      if (!quoteFresh(quote)) throw new Error('The price is over a minute old. Get a new one first.');
      return messenger.write('deposit_for_burn_with_hook', burnArgs({ from, quote, to }), from, opt);
    },
  };
}

/** Where a transfer is: 'attesting', 'delivering', 'done' (with the other chain's tx) or 'failed'. */
export async function sendOutStatus({ hash, chain, fetchFn = globalThis.fetch }) {
  const res = await fetchFn(`${CCTP.iris}/v2/messages/${CCTP.domain}?transactionHash=${hash}`);
  if (res.status === 404) return { state: 'attesting' };
  if (!res.ok) throw new Error('Circle’s status page didn’t answer; the transfer isn’t affected.');
  const m = (await res.json())?.messages?.[0];
  if (/^0x[0-9a-fA-F]{64}$/.test(m?.forwardTxHash ?? '')) return { state: 'done', tx: m.forwardTxHash, href: `${CHAINS[chain].explorer}/tx/${m.forwardTxHash}` };
  if (/fail/i.test(m?.forwardState ?? '')) return { state: 'failed', detail: m.forwardState };
  return { state: m?.status === 'complete' ? 'delivering' : 'attesting', detail: m?.forwardState ?? null };
}
