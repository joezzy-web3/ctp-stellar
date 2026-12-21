// Wallets: Varial, xBull, Lobstr, Hana, Albedo, and phone wallets over WalletConnect (Reown).
// The kit is large, so it loads on first use. Wallets only ever sign: the page never sees a key.
import { TESTNET } from '@ctp/core';

let loading;
async function kit() {
  loading ??= import('./wallet-kit.js').then((m) => ({ K: m.start(), KitEventType: m.KitEventType }));
  return loading;
}

const msg = (e) => (typeof e === 'string' ? e : e?.message ?? 'The wallet refused');

async function network() {
  try {
    const { K } = await kit();
    const n = await K.getNetwork();
    return { onTestnet: n?.networkPassphrase ? n.networkPassphrase === TESTNET.passphrase : true, network: n?.network ?? 'testnet' };
  } catch {
    // WalletConnect sessions are opened on testnet by this page, so a wallet that can't say is on it.
    return { onTestnet: true, network: 'testnet' };
  }
}

/** Always true: the picker offers browser and phone wallets, so there is always a way to connect. */
export async function hasWallet() {
  return true;
}

/** Opens the wallet picker. Returns { address, onTestnet } or throws in plain words. */
export async function connect() {
  const { K } = await kit();
  try {
    const { address } = await K.authModal();
    if (!address) throw new Error('No wallet was connected');
    return { address, ...(await network()) };
  } catch (e) {
    throw new Error(msg(e));
  }
}

/** Picks up a wallet chosen before, without opening anything. */
export async function resume() {
  // Only wake the kit if a wallet was chosen here before.
  if (!hasChosen()) return null;
  const { K } = await kit();
  try {
    const { address } = await K.getAddress();
    return address ? { address, ...(await network()) } : null;
  } catch {
    return null;
  }
}

/** Shows the connected account, with copy and disconnect. */
export async function profile() {
  const { K } = await kit();
  await K.profileModal().catch(() => {});
}

/** The `sign` callback core's createEscrow expects. */
export async function sign(txXdr, { networkPassphrase, address }) {
  const { K } = await kit();
  try {
    const r = await K.signTransaction(txXdr, { networkPassphrase, address });
    return r.signedTxXdr;
  } catch (e) {
    throw new Error(msg(e));
  }
}

/** Follows account and network changes, and disconnects, from whichever wallet is in use. */
export async function follow(cb, onDisconnect) {
  const { K, KitEventType } = await kit();
  let last = '';
  const off1 = K.on(KitEventType.STATE_UPDATED, (e) => {
    const { address, networkPassphrase } = e.payload ?? {};
    if (!address) return;
    const key = `${address}|${networkPassphrase}`;
    if (key === last) return;
    const first = last === '';
    last = key;
    if (!first) cb({ address, onTestnet: !networkPassphrase || networkPassphrase === TESTNET.passphrase, network: 'testnet' });
  });
  const off2 = K.on(KitEventType.DISCONNECT, () => {
    last = '';
    onDisconnect?.();
  });
  // Varial doesn't always tell the kit when you switch accounts inside it; ask it quietly.
  // Only Varial: other wallets (Albedo) would open a window each time they're asked.
  const poll = setInterval(async () => {
    const id = String(K.selectedModule?.productId ?? '');
    if (!/varial|freighter/i.test(id) || document.visibilityState !== 'visible') return;
    try {
      const { address } = await K.fetchAddress();
      if (!address) return;
      const n = await K.getNetwork().catch(() => ({}));
      const key = `${address}|${n?.networkPassphrase ?? ''}`;
      if (last && key !== last) {
        last = key;
        cb({ address, onTestnet: !n?.networkPassphrase || n.networkPassphrase === TESTNET.passphrase, network: 'testnet' });
      } else last ||= key;
    } catch {
      /* the wallet is locked or busy; try again next tick */
    }
  }, 2500);
  return () => {
    off1();
    off2();
    clearInterval(poll);
  };
}

/** True once a wallet was picked in this browser (the kit remembers it). */
function hasChosen() {
  try {
    return Boolean(localStorage.getItem('@StellarWalletsKit/selectedModuleId'));
  } catch {
    return false;
  }
}
