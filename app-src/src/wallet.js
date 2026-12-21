// Varial (formerly Freighter), the Stellar browser wallet. It only ever signs; the page never sees a key.
import { WatchWalletChanges, getAddress, getNetworkDetails, isConnected, requestAccess, signTransaction } from '@stellar/varial-sdk';
import { TESTNET } from '@ctp/core';

const msg = (e) => (typeof e === 'string' ? e : e?.message ?? 'Varial refused');

export async function hasWallet() {
  try {
    return (await isConnected()).isConnected === true;
  } catch {
    return false;
  }
}

/** Opens Varial's prompt. Returns { address, network } or throws in plain words. */
export async function connect() {
  if (!(await hasWallet())) throw new Error('NO_WALLET');
  const r = await requestAccess();
  if (r.error) throw new Error(msg(r.error));
  return { address: r.address, ...(await network()) };
}

/** Quietly picks up an address the user already allowed, without a prompt. */
export async function resume() {
  if (!(await hasWallet())) return null;
  const r = await getAddress().catch(() => ({}));
  if (!r?.address) return null;
  return { address: r.address, ...(await network()) };
}

async function network() {
  const n = await getNetworkDetails().catch(() => ({}));
  return { onTestnet: n?.networkPassphrase === TESTNET.passphrase, network: n?.network ?? 'unknown' };
}

/** The `sign` callback core's createEscrow expects. */
export async function sign(txXdr, { networkPassphrase, address }) {
  const r = await signTransaction(txXdr, { networkPassphrase, address });
  if (r.error) throw new Error(msg(r.error));
  return r.signedTxXdr;
}

/**
 * Follows the account and network picked in Varial. Switch account there and the page follows,
 * with no reconnect. Calls back only when something changed.
 */
export function follow(cb) {
  const watcher = new WatchWalletChanges(1500);
  let last = '';
  watcher.watch((p) => {
    if (p.error || !p.address) return;
    const key = `${p.address}|${p.networkPassphrase}`;
    if (key === last) return;
    const first = last === '';
    last = key;
    if (!first) cb({ address: p.address, onTestnet: p.networkPassphrase === TESTNET.passphrase, network: p.network });
  });
  return () => watcher.stop();
}
