// Anyone can start an escrow: a fresh copy deployed from the same uploaded code (wasm hash),
// with the caller's wallet as its buyer. One escrow per buyer keeps each company's money,
// counters and agent separate. Nothing here needs a backend: the wallet signs both steps.
import { Buffer } from 'buffer';
import { Address, BASE_FEE, Keypair, Operation, StrKey, TransactionBuilder, nativeToScVal, rpc, scValToNative, xdr } from '@stellar/stellar-sdk';
import { TESTNET, arg } from './escrow.js';

/** The `setup` lists: signers as { account, role } maps (1 receiver, 2 approver). */
/** A counter's role: 1 receiver, 2 approver. */
arg.role = (n) => nativeToScVal(n, { type: 'u32' });
arg.signers = (list) =>
  xdr.ScVal.scvVec(
    list.map(({ account, role }) =>
      xdr.ScVal.scvMap([
        new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol('account'), val: arg.address(account) }),
        new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol('role'), val: arg.role(role) }),
      ]),
    ),
  );
arg.addresses = (list) => xdr.ScVal.scvVec(list.map((a) => arg.address(a)));

/** Sends one prepared contract transaction, signed by `sign(xdr, { networkPassphrase, address })`. */
async function sendPrepared(server, passphrase, op, from, sign, pollMs = 1000) {
  const account = await server.getAccount(from);
  const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: passphrase }).addOperation(op).setTimeout(120).build();
  const prepared = await server.prepareTransaction(tx);
  const signed = TransactionBuilder.fromXDR(await sign(prepared.toXDR(), { networkPassphrase: passphrase, address: from }), passphrase);
  const sent = await server.sendTransaction(signed);
  if (sent.status === 'ERROR') throw new Error(`send failed: ${JSON.stringify(sent.errorResult ?? sent)}`);
  for (let i = 0; i < 60; i++) {
    const got = await server.getTransaction(sent.hash);
    if (got.status === 'SUCCESS') return { hash: sent.hash, value: got.returnValue ? scValToNative(got.returnValue) : null };
    if (got.status === 'FAILED') throw new Error(`transaction ${sent.hash} failed`);
    await new Promise((r) => setTimeout(r, pollMs));
  }
  throw new Error(`transaction ${sent.hash} not confirmed yet`);
}

/**
 * Deploys a new escrow from the template code, with `admin` (the caller's wallet) as its buyer.
 * USDC by default; the payout hold is 60 s on this testnet build (24 h with the mainnet feature).
 */
export async function deployEscrow({ admin, sign, token = TESTNET.usdc, holdSecs = 60, wasmHash = TESTNET.wasmHash, rpcUrl = TESTNET.rpcUrl, passphrase = TESTNET.passphrase, server }) {
  const s = server ?? new rpc.Server(rpcUrl);
  const op = Operation.createCustomContract({
    address: Address.fromString(admin),
    wasmHash: Buffer.from(wasmHash, 'hex'),
    salt: Buffer.from(Keypair.random().rawPublicKey()),
    constructorArgs: [arg.address(admin), arg.address(token), nativeToScVal(BigInt(holdSecs), { type: 'u64' })],
  });
  const r = await sendPrepared(s, passphrase, op, admin, sign);
  return { hash: r.hash, escrow: r.value };
}

/** Which code an escrow runs: its wasm hash in hex, or null if it isn't a wasm contract. */
export async function escrowCode(server, escrowId) {
  if (!StrKey.isValidContract(escrowId)) return null;
  const inst = await server.getContractInstance(escrowId);
  const ex = inst?.executable;
  if (ex?.type !== 'contractExecutableWasm') return null;
  // The SDK wraps the hash: executable.wasmHash is a Hash whose `value` holds the 32 bytes.
  const raw = ex.wasmHash?.value;
  if (raw?.length !== 32) throw new Error('could not read the contract’s code hash');
  return [...raw].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** True when the escrow runs the Clear to Pay template, byte for byte; null when the node can't be read. */
export async function isTemplateEscrow(server, escrowId, wasmHash = TESTNET.wasmHash) {
  let code;
  try {
    code = await escrowCode(server, escrowId);
  } catch {
    return null;
  }
  return code === wasmHash;
}
