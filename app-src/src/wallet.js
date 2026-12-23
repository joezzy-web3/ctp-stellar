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

/**
 * Asks Varial which account is active, without ever opening a window. The kit's own fetchAddress
 * asks for permission too, so calling it on a timer opened a new Varial window every tick while the
 * wallet was locked or on an account this page hadn't met. Returns null when Varial won't say.
 */
export async function quietAccount(K) {
  try {
    const { address } = await K.selectedModule.getAddress({ skipRequestAccess: true });
    if (!address) return null;
    const n = await K.getNetwork().catch(() => null);
    return { address, onTestnet: !n?.networkPassphrase || n.networkPassphrase === TESTNET.passphrase, network: 'testnet' };
  } catch {
    return null;
  }
}

/**
 * Follows account and network changes, and disconnects, from whichever wallet is in use.
 * `current()` is what the page shows now: { address, onTestnet }. `onSilent(true)` means the wallet
 * is locked or on an account that hasn't connected here; the person reconnects with a click.
 */
export async function follow({ current, onChange, onDisconnect, onSilent }) {
  const { K, KitEventType } = await kit();
  const tell = (w) => {
    const now = current();
    if (now.address && (w.address !== now.address || w.onTestnet !== now.onTestnet)) onChange(w);
  };
  const off1 = K.on(KitEventType.STATE_UPDATED, (e) => {
    const { address, networkPassphrase } = e.payload ?? {};
    if (address) tell({ address, onTestnet: !networkPassphrase || networkPassphrase === TESTNET.passphrase, network: 'testnet' });
  });
  const off2 = K.on(KitEventType.DISCONNECT, () => onDisconnect?.());
  // Varial doesn't always tell the kit when you switch accounts inside it, so look, quietly.
  // Only Varial: other wallets (Albedo) would open a window each time they're asked.
  let looking = false;
  const poll = setInterval(async () => {
    const id = String(K.selectedModule?.productId ?? '');
    if (looking || !current().address || !/varial|freighter/i.test(id) || document.visibilityState !== 'visible') return;
    looking = true;
    const w = await quietAccount(K);
    looking = false;
    onSilent?.(!w);
    if (w) tell(w);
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
