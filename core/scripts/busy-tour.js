// Judge mode on a bad day: the real testnet, but a quarter of the dry runs are answered "queue
// full", some transactions are turned away and some are accepted and then lost, the way a busy
// node behaves. The tour must still finish. `npm run tour:busy -- 22` repeats the same bad day.
import { rpc } from '@stellar/stellar-sdk';

let x = Number(process.argv[2] ?? Date.now()) & 0x7fffffff;
const chance = () => (x = (x * 48271) % 0x7fffffff) / 0x7fffffff;
const did = { queue_full: 0, turned_away: 0, lost: 0 };
const { simulateTransaction, sendTransaction } = rpc.Server.prototype;

rpc.Server.prototype.simulateTransaction = async function (...a) {
  if (chance() < 0.25) {
    did.queue_full += 1;
    throw { code: -32004, message: 'preflight queue full; retry later' };
  }
  return simulateTransaction.apply(this, a);
};
rpc.Server.prototype.sendTransaction = async function (tx) {
  const c = chance();
  const hash = Buffer.from(tx.hash()).toString('hex');
  if (c < 0.15) return (did.turned_away += 1), { status: 'TRY_AGAIN_LATER', hash };
  if (c < 0.25) return (did.lost += 1), { status: 'PENDING', hash };
  return sendTransaction.call(this, tx);
};
process.on('exit', () => console.log('made to misbehave:', JSON.stringify(did)));

await import('./tour.js');
