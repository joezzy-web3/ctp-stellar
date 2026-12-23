// One command for a fresh live escrow: build, deploy, list the cast and play the demo orders.
//   npm run go-live
// The Stellar CLI signs from its own key store: this script never sees a secret. The one thing it
// can't do is the receiver's fingerprint, so it prints a link for the phone and waits. Safe to run
// again: it remembers how far it got.
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Address, BASE_FEE, Contract, TransactionBuilder, rpc, scValToNative } from '@stellar/stellar-sdk';
import { TESTNET, arg, contractError, createEscrow, unitsToUsdc } from '../src/index.js';
import { PLAN, RICE, WHO, cliSigner, localKit, play, total } from './demo-orders.js';

const root = new URL('../../', import.meta.url).pathname;
// The demo receiver's fingerprint account. A new phone: PHONE=C… npm run go-live
let PHONE = process.env.PHONE || 'CDWUJ67QDL3E7KOLPXMV7EGA6RJBXFMYY2NV5N6CU62HDQQ4EDK52LVH';
const APPROVER = 'GBTBFVVDS4GJJO2N4SMPVWRPAIE3IHCF2O3TSPZGLFDSFLOZOODXMFV6';
const HOLD_SECS = 60;
const WASM = join(root, 'target/wasm32v1-none/release/ctp_escrow.wasm');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function usdcOf(server, who) {
  const tx = new TransactionBuilder(await server.getAccount(TESTNET.readAccount), { fee: BASE_FEE, networkPassphrase: TESTNET.passphrase })
    .addOperation(new Contract(TESTNET.usdc).call('balance', arg.address(who)))
    .setTimeout(60)
    .build();
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw new Error(sim.error);
  return BigInt(scValToNative(sim.result.retval));
}

async function main() {
  const { cli, keys, sign } = cliSigner();
  const kit = localKit((t, h) => {
    done.txs.push([t, h]);
    save();
  });
  const file = join(kit.home, 'go-live.json');
  const done = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { txs: [] };
  const save = () => writeFileSync(file, JSON.stringify(done, null, 2));
  // Remembered, so a second run needs no PHONE=.
  PHONE = process.env.PHONE || done.phone || PHONE;
  Address.fromString(PHONE);
  done.phone = PHONE;
  const old = createEscrow({ ...TESTNET, sign });

  console.log('\n1/5 Building the contract');
  if (spawnSync('stellar', ['contract', 'build', '--package', 'ctp-escrow'], { cwd: root, stdio: 'inherit' }).status !== 0) throw new Error('The contract did not build. Nothing was sent.');
  const wasm = createHash('sha256').update(readFileSync(WASM)).digest('hex');
  if (done.escrow && done.wasm !== wasm) Object.assign(done, { escrow: null, ready: false, txs: [] });
  if (wasm === TESTNET.wasmHash && !done.escrow) throw new Error('This code is already live. Pull the latest code first (git pull). Nothing was sent.');

  console.log('\n2/5 Checking the buyer’s test USDC');
  const mine = done.escrow && createEscrow({ ...TESTNET, escrow: done.escrow, sign });
  let orders = mine ? await mine.orders() : [];
  if (orders.some((o) => o.title === RICE.title && !o.refunded && o.receiver !== PHONE)) {
    // That order names another phone. Take the money back and start on a clean escrow.
    for (const o of orders.filter((x) => !x.paid && !x.refunded)) {
      if (o.accepted) await mine.write('release_to_buyer', [arg.address(WHO.supplier), arg.u64(o.id)], WHO.supplier);
      else await mine.write('refund', [arg.u64(o.id)], WHO.buyer);
      console.log(`✓ order #${o.id}: ${unitsToUsdc(o.amount)} USDC back to the buyer`);
    }
    Object.assign(done, { escrow: null, ready: false, txs: [] });
    save();
    orders = [];
  }
  const need = [RICE, ...PLAN].filter((p) => !orders.some((o) => o.title === p.title && !o.refunded)).reduce((a, p) => a + BigInt(total(p)), 0n);
  let have = await usdcOf(old.server, WHO.buyer);
  if (have < need && done.escrow !== TESTNET.escrow) {
    // The two open demo orders on the previous escrow: the supplier hands the buyer its money back.
    for (const o of await old.orders()) {
      if (have >= need || o.paid || o.refunded || !o.accepted || o.supplier !== WHO.supplier || !PLAN.some((p) => p.title === o.title)) continue;
      const r = await old.write('release_to_buyer', [arg.address(WHO.supplier), arg.u64(o.id)], WHO.supplier);
      console.log(`✓ previous escrow, order #${o.id}: ${unitsToUsdc(o.amount)} USDC back to the buyer\n    ${TESTNET.explorer}/tx/${r.hash}`);
      have = await usdcOf(old.server, WHO.buyer);
    }
  }
  if (have < need) {
    throw new Error(`The buyer has ${unitsToUsdc(have)} test USDC and needs ${unitsToUsdc(need)}. Nothing was deployed.\nGet more at https://faucet.circle.com (choose Stellar testnet), for this address:\n  ${WHO.buyer}\nThen run this again.`);
  }
  console.log(`✓ ${unitsToUsdc(have)} USDC, enough`);

  console.log('\n3/5 Deploying');
  if (!done.escrow) {
    done.escrow = execFileSync(
      'stellar',
      ['contract', 'deploy', '--wasm', WASM, '--source', keys.get(WHO.buyer), '--network', 'testnet', '--', '--admin', WHO.buyer, '--token', TESTNET.usdc, '--hold_secs', String(HOLD_SECS)],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] },
    ).trim().split('\n').at(-1);
    done.wasm = wasm;
    save();
  }
  Address.fromString(done.escrow);
  console.log(`✓ escrow ${done.escrow}`);
  const esc = createEscrow({ ...TESTNET, escrow: done.escrow, sign });
  if (!done.ready) {
    if ((await esc.signerRole(WHO.receiver)) == null) {
      const signers = [{ account: WHO.receiver, role: 1 }, { account: APPROVER, role: 2 }, { account: PHONE, role: 1 }];
      const r = await esc.write('setup', [arg.signers(signers), arg.addresses([WHO.agent]), arg.addresses([WHO.supplier])], WHO.buyer);
      kit.say('setup: receiver, approver, fingerprint receiver, agent and supplier listed', r.hash);
    }
    done.ready = true;
    save();
  }
  if ((await esc.signerRole(PHONE)) == null) kit.say('the buyer lists the new phone', (await esc.write('add_signer', [arg.address(PHONE), arg.role(1)], WHO.buyer)).hash);

  console.log('\n4/5 Playing the orders');
  await play(esc, RICE, { ...kit, phone: PHONE });
  for (const p of PLAN) await play(esc, p, kit);

  console.log('\n5/5 The fingerprint order');
  const link = `https://cleartopay-stellar.vercel.app/app/?escrow=${done.escrow}#/signer/touch`;
  const wait = async (o, step) => {
    console.log(step === 'seal' ? `\n  On your phone, in the same browser as last time, open:\n\n  ${link}\n\n  Type 10 and seal it with your fingerprint. Waiting for you…` : '\n  Sealed. Now tap Unseal on the phone. Waiting for you…');
    for (let i = 0; i < 360; i++) {
      await sleep(5000);
      const now = await esc.getOrder(o.id).catch(() => null);
      if (now?.[step === 'seal' ? 'commits' : 'reveals'].some((c) => c.signer === PHONE)) return;
    }
    throw new Error('No count came from the phone in 30 minutes');
  };
  const rice = await play(esc, RICE, { ...kit, phone: PHONE, wait });
  if (!rice.paid) throw new Error('The rice order is not paid yet');

  console.log(`\n========== COPY FROM HERE ==========\nescrow ${done.escrow}\nwasm   ${done.wasm}\n${cli(['--version']).split('\n')[0]}`);
  for (const [t, h] of done.txs) console.log(`${h}  ${t}`);
  console.log('=========== TO HERE ===========\nPaste that to Claude. It holds public addresses and hashes only.');
}

main().catch((e) => {
  const why = contractError(e);
  console.error(`\n${why ? `The contract refused: ${why.words} (#${why.code}).` : String(e?.message ?? e).slice(0, 700)}\nIt is safe to run this again.\n`);
  process.exit(1);
});
