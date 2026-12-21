// Freighter, the Stellar browser wallet. It only ever signs; the page never sees a key.
import { getAddress, getNetworkDetails, isConnected, requestAccess, signTransaction } from '@stellar/freighter-api';
import { TESTNET } from '@ctp/core';

const msg = (e) => (typeof e === 'string' ? e : e?.message ?? 'Freighter refused');

export async function hasFreighter() {
  try {
    return (await isConnected()).isConnected === true;
  } catch {
    return false;
  }
}

/** Opens Freighter's prompt. Returns { address, network } or throws in plain words. */
export async function connect() {
  if (!(await hasFreighter())) throw new Error('NO_FREIGHTER');
  const r = await requestAccess();
  if (r.error) throw new Error(msg(r.error));
  return { address: r.address, ...(await network()) };
}

/** Quietly picks up an address the user already allowed, without a prompt. */
export async function resume() {
  if (!(await hasFreighter())) return null;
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
