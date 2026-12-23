// Runs judge mode from a terminal or CI: a fresh cast, its own escrow, one whole order and five
// refused attacks on Stellar testnet. No keys needed. Exits 1 if any step or attack misbehaves.
import { TESTNET, runTour } from '../src/index.js';

let bad = 0;
const t0 = Date.now();
const res = await runTour((s) => {
  if (!s.ok) bad += 1;
  const mark = s.kind === 'attack' ? (s.ok ? 'REFUSED' : 'ALLOWED!') : s.kind === 'x402' ? (s.ok ? 'PAID' : 'FAIL') : s.kind === 'note' ? 'note' : s.kind === 'held' && s.ok ? 'HELD' : s.ok ? 'ok' : 'FAIL';
  console.log(`${String(Math.round((Date.now() - t0) / 1000)).padStart(4)}s  ${mark.padEnd(8)} ${s.title}${s.code ? ` (#${s.code})` : ''}`);
  if (s.kind === 'note' || s.kind === 'x402' || !s.ok) console.log(`        ${s.text}`);
  if (s.tx) console.log(`        ${TESTNET.explorer}/tx/${s.tx}`);
});
console.log(`\nescrow ${res.escrow}, order #${res.order}, paid: ${res.paid}, ${res.links.length} transactions`);
if (bad || !res.paid) process.exit(1);
