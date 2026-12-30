// Counting with a fingerprint or face. A counter's account is a small contract on Stellar
// (OpenZeppelin's smart account, through Smart Account Kit) that obeys one passkey, kept by the
// phone. Loaded only when someone counts this way. The account never holds money: it only counts.
import { Keypair, contract, rpc } from '@stellar/stellar-sdk';
import { LocalStorageAdapter, SmartAccountKit } from 'smart-account-kit';
import { TESTNET, arg, befriend, networkTrouble, retry } from '@ctp/core';

// The kit's published testnet contract that checks passkey signatures.
const VERIFIER = 'CC7EKIHQP3TN4CARQDND6CEOY2UXLWWC2X5GHTD5NLAT7BG5GPZIOM3F';
// Rule 0 is the account's own default rule: its one passkey signs.
const OWN_RULE = async () => [0];

// Before the touch nothing has been signed or sent, so a busy network just means: ask again.
const patient = (fn) => retry(fn, { when: networkTrouble, tries: 7, grow: 1.6 });

const failed = (r, what) => new Error(r?.error?.message ?? `${what} didn’t go through`);

/**
 * `saved` is what this browser kept: { payer, credentialId, address } or null. `save` stores it.
 * The payer is a throwaway testnet account that only pays network fees. It has no say over the
 * counting account, and nothing of value is ever sent to it.
 */
export function createTouch({ saved = null, save = () => {}, net = TESTNET, webAuthn, storage, rpId, fetchFn = (...a) => globalThis.fetch(...a) } = {}) {
  let mine = saved?.payer ? { ...saved } : { payer: Keypair.random().secret() };
  const payer = Keypair.fromSecret(mine.payer).publicKey();
  const server = new rpc.Server(net.rpcUrl);
  let funding;
  let connected;

  const keep = (more) => {
    mine = { ...mine, ...more };
    save(mine);
  };

  /** Gives the fee account free testnet XLM, once. Repeats are harmless: a funded account stays. */
  function fund() {
    funding ??= (async () => {
      if (await server.getAccount(payer).then(() => true, () => false)) return;
      await befriend(payer, { net, fetchFn }).catch(async (e) => {
        if (!(await server.getAccount(payer).then(() => true, () => false))) throw e;
      });
    })().catch((e) => {
      funding = null;
      throw e;
    });
    return funding;
  }

  // Public details only (which passkey, which account). The passkey itself never leaves the phone.
  const kept = storage ?? new LocalStorageAdapter();
  const kit = new SmartAccountKit({
    rpcUrl: net.rpcUrl,
    networkPassphrase: net.passphrase,
    accountWasmHash: net.touchWasm,
    webauthnVerifierAddress: VERIFIER,
    deployerSecret: mine.payer,
    indexerUrl: false,
    ...(rpId ? { rpId } : {}),
    ...(webAuthn ? { webAuthn } : {}),
    storage: kept,
  });

  /**
   * The network may accept the account and confirm it late, after the kit stopped waiting. The
   * kit needs the transaction and its ledger to trust the account later, so look them up.
   */
  async function confirmLate(hash) {
    const got = await server.pollTransaction(hash, { attempts: 30 });
    if (got.status !== 'SUCCESS') return false;
    await kept.update(mine.credentialId, { deploymentStatus: 'deployed', deploymentError: undefined, creationTransactionHash: hash, creationLedger: got.ledger });
    return true;
  }

  /**
   * Makes the counting account: one touch, then one transaction. The touch comes first, because
   * phones only allow it straight after a tap. If the transaction fails, trying again reuses the
   * passkey already made instead of leaving a spare one on the phone.
   */
  async function create() {
    if (mine.address) return { address: mine.address };
    const known = mine.credentialId ? await kept.get(mine.credentialId) : null;
    if (!known) {
      fund().catch(() => {}); // starts now, checked below: the wait hides behind the touch
      const { credentialId } = await kit.credentials.create({ appName: 'Clear to Pay', nickname: 'Counter' });
      keep({ credentialId });
    }
    await fund();
    const earlier = known?.deploymentTransactionHash;
    if (earlier && (await confirmLate(earlier))) {
      keep({ address: known.contractId });
      return { address: mine.address, hash: earlier };
    }
    const { contractId, submitResult: r } = await kit.credentials.deploy(mine.credentialId, { autoSubmit: true });
    await kept.update(mine.credentialId, { contractId });
    if (!r?.success && !(r?.hash && (await confirmLate(r.hash)))) throw failed(r, 'Setting up');
    keep({ address: contractId });
    return { address: contractId, hash: r.hash };
  }

  /** Reads the account and checks this passkey still controls it. No touch needed. */
  function connect() {
    connected ??= kit.connectWallet({ credentialId: mine.credentialId, contractId: mine.address }).catch((e) => {
      connected = null;
      throw e;
    });
    return connected;
  }

  /** One contract call, approved with one touch. The touch signs this exact call and no other. */
  async function write(escrow, method, args) {
    if (!mine.address) throw new Error('Set up your fingerprint first');
    await fund();
    await connect();
    const tx = await patient(() => contract.AssembledTransaction.build({
      contractId: escrow,
      method,
      args,
      publicKey: payer,
      rpcUrl: net.rpcUrl,
      networkPassphrase: net.passphrase,
      parseResultXdr: (v) => v,
    }));
    const sim = tx.simulation;
    // A refusal shows up here, before the phone asks for a touch.
    if (sim && rpc.Api.isSimulationError(sim)) throw new Error(sim.error);
    const r = await kit.signAndSubmit(tx, { resolveContextRuleIds: OWN_RULE });
    if (!r.success) throw failed(r, 'Your count');
    return { hash: r.hash };
  }

  return {
    payer,
    address: () => mine.address ?? null,
    warm: () => (mine.address ? Promise.all([fund(), connect()]) : Promise.resolve()),
    create,
    write,
    commitCount: (escrow, me, id, sealHex) => write(escrow, 'commit_count', [arg.address(me), arg.u64(id), arg.bytes32(sealHex)]),
    revealCount: (escrow, me, id, qty, saltHex) => write(escrow, 'reveal_count', [arg.address(me), arg.u64(id), arg.u64(qty), arg.bytes32(saltHex)]),
  };
}
