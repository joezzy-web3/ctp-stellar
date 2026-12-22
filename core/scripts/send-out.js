// Sends the demo supplier's testnet USDC to another chain, to prove the route.
//   npm run send-out -- --to 0x… [--amount 1] [--chain base] [--key ctp-supplier]
// The Stellar CLI signs from its own key store: this script never sees a secret.
import { execFileSync } from 'node:child_process';
import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';
import { CHAINS, TESTNET, checkDestination, createSendOut, quoteFresh, quoteSendOut, sendOutStatus, show, toUnits } from '../src/index.js';

const { values: v } = parseArgs({ options: { to: { type: 'string' }, amount: { type: 'string', default: '1' }, chain: { type: 'string', default: 'base' }, key: { type: 'string', default: 'ctp-supplier' } } });
const stop = (m) => {
  console.error(`\n${m}\n`);
  process.exit(1);
};
const cli = (args, input) => execFileSync('stellar', args, { encoding: 'utf8', input, stdio: ['pipe', 'pipe', 'inherit'] }).trim();

try {
  const dest = checkDestination(v.to);
  if (!dest.ok) stop(dest.why);
  const from = cli(['keys', 'address', v.key]);
  const out = createSendOut({ ...TESTNET, sign: async (tx) => cli(['tx', 'sign', '--sign-with-key', v.key, '--network', 'testnet'], tx) });
  const amount = toUnits(v.amount);
  const have = await out.balance(from);
  if (have < amount) stop(`${v.key} holds ${show(have)} USDC, less than ${show(amount)}.`);

  let q = await quoteSendOut({ chain: v.chain, amount });
  const c = CHAINS[v.chain];
  console.log(`\n  You send      ${show(q.amount)} USDC from Stellar (${from.slice(0, 4)}…${from.slice(-4)})\n  Circle's fee  ${show(q.fee)} USDC\n  Arrives       ${show(q.receives)} USDC on ${c.network}\n  To            ${dest.address}${dest.warn ? `\n  Careful       ${dest.warn}` : ''}\n\n  This can't be undone.\n`);
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const yes = await rl.question('  Type the last 4 characters of the address to send: ');
  rl.close();
  if (yes.trim().toLowerCase() !== dest.address.slice(-4).toLowerCase()) stop('That doesn’t match. Nothing was sent.');

  if ((await out.allowance(from)) < amount) console.log(`  1/2 allowed    ${TESTNET.explorer}/tx/${(await out.approve(from, q)).hash}`);
  if (!quoteFresh(q)) {
    const again = await quoteSendOut({ chain: v.chain, amount });
    if (again.fee > q.fee) stop(`Circle’s fee went up to ${show(again.fee)} USDC. Nothing was sent; run it again to accept.`);
    q = again;
  }
  const { hash } = await out.burn(from, q, dest.address);
  console.log(`  2/2 sent       ${TESTNET.explorer}/tx/${hash}`);

  let last = '';
  for (let i = 0; i < 120; i++) {
    const s = await sendOutStatus({ hash, chain: v.chain }).catch(() => ({ state: last || 'attesting' }));
    if (s.state !== last) console.log(`  ${(last = s.state)}${s.detail ? ` (${s.detail})` : ''}`);
    if (s.state === 'done') {
      console.log(`\n  Arrived on ${c.network}: ${s.href}\n`);
      process.exit(0);
    }
    if (s.state === 'failed') stop('Circle says the delivery failed. The burn is on Stellar and can still be claimed; send me this output.');
    await new Promise((r) => setTimeout(r, 5000));
  }
  stop(`Still on its way after 10 minutes. Send me this hash: ${hash}`);
} catch (e) {
  stop(String(e?.message ?? e).slice(0, 600));
}
