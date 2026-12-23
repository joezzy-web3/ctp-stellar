// The demo orders on the live escrow. `npm run go-live` plays all three; `npm run demo-orders`
// plays the two that stay open, each waiting at a different step.
// The Stellar CLI signs from its own key store: this script never sees a secret. Safe to run
// again: it finds the orders it already made and carries on from where they stand.
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { TESTNET, arg, contractError, createEscrow, sealHash, unitsToUsdc, usdcToUnits } from '../src/index.js';

/** The demo cast (see DEPLOYMENT.md). */
export const WHO = {
  buyer: 'GCU4VNU24LMRQO3W6FWTS7UDGPE2CV3LGJBEKHSWNGV5T6I6QBTE7G5E',
  supplier: 'GDOZXEEIFQWJU3XXJBMH2IYCTC5IKHXSHG5FOWDN3VNUS77B4EYORAJ3',
  receiver: 'GCDPDOIVRQYCABUZHWRQXKBVED5JQAGFFRW3Y32HQP637VPJB46R56PE',
  rep: 'GD4ZH3A774JP4BF35GA5PLJEW5JCSLSNQ3O5M7SWFA77REQ7MT3M3DAS',
  agent: TESTNET.readAccount,
  referee: 'GCMBSU565DYDEJL7KCUF2IZVNUMCC6TWAY6L2KBDKBVRJWLCSLJOVVFH',
};

export const PLAN = [
  { title: 'Palm oil, 25 L drum', qty: 4, price: '2.00', stop: 'invoiced', file: 'palm-oil', no: 'PALM-002' },
  { title: 'Cement, 50 kg bag', qty: 5, price: '1.00', stop: 'accepted' },
];

/**
 * The order that goes all the way to paid. The receiver counts with a fingerprint, on a phone:
 * no script can do that part, so this one waits for it. The supplier delivers and counts itself.
 */
export const RICE = { title: 'Rice, 50 kg bag', qty: 10, price: '1.00', stop: 'paid', file: 'rice', no: 'RICE-001', touch: true };

export const total = (p) => (BigInt(usdcToUnits(p.price)) * BigInt(p.qty)).toString();

/**
 * Takes one planned order as far as its stop, from wherever it stands now. A `touch` order needs
 * a person for the receiver's part: `wait(order, step)` holds until it's done, and without it the
 * order is left waiting there.
 */
export async function play(esc, p, { by, seals, saveSeal, saveInvoice, say, wait = null, phone = null }) {
  const who = p.touch ? { ...WHO, receiver: phone, rep: WHO.supplier } : WHO;
  const ours = p.touch ? ['rep'] : ['receiver', 'rep'];
  let o = (await esc.orders()).find((x) => x.title === p.title && !x.refunded);
  const again = async () => (o = await esc.getOrder(o.id));
  if (!o) {
    const order = { title: p.title, supplier: who.supplier, expected_qty: p.qty, amount: total(p), receiver: who.receiver, approver: null, invoice_by: by, agent: who.agent, referee: who.referee };
    const r = await esc.createOrder(order, WHO.buyer);
    say(`#${Number(r.value)} ${p.title}: buyer locks ${unitsToUsdc(total(p))} USDC`, r.hash);
    o = await esc.getOrder(Number(r.value));
  }
  if (!o.accepted) {
    say(`#${o.id} supplier accepts`, (await esc.acceptOrder(who.supplier, o.id, { invoiceBy: o.invoice_by, referee: who.referee, rep: who.rep })).hash);
    await again();
  }
  if (p.stop === 'accepted') return o;

  for (const k of ours) {
    const key = `${esc.escrow}.${o.id}.${o.recounts}.${k}`;
    if (o.reveals.some((r) => r.signer === who[k])) continue;
    const sealed = o.commits.find((c) => c.signer === who[k]);
    if (sealed && seals[key] && sealed.hash === sealHash(o.id, o.recounts, who[k], p.qty, seals[key])) continue;
    if (sealed && o.reveals.length) throw new Error(`#${o.id}: the ${k}'s seal was made somewhere else, so it has to be unsealed there`);
    // Saved before it is sent, so a run that stops here can still unseal.
    saveSeal(key, (seals[key] = randomBytes(32).toString('hex')));
    say(`#${o.id} ${k} seals a count`, (await esc.commitCount(who[k], o.id, sealHash(o.id, o.recounts, who[k], p.qty, seals[key]))).hash);
  }
  await again();
  const person = async (list, step) => {
    if (!p.touch || o[list].some((c) => c.signer === who.receiver)) return true;
    if (!wait) return false;
    await wait(o, step);
    await again();
    return true;
  };
  if (!(await person('commits', 'seal'))) return o;
  for (const k of ours) {
    if (o.reveals.some((r) => r.signer === who[k])) continue;
    say(`#${o.id} ${k} unseals: ${p.qty}`, (await esc.revealCount(who[k], o.id, p.qty, seals[`${esc.escrow}.${o.id}.${o.recounts}.${k}`])).hash);
  }
  if (!(await person('reveals', 'unseal'))) return o;
  await again();
  if (p.touch && o.reveals.some((r) => r.qty !== p.qty)) throw new Error(`#${o.id}: the counts disagree (${o.reveals.map((r) => r.qty).join(' and ')}), so the contract holds the money. Tell Claude before going on`);

  if (!o.invoice) {
    const text = `INVOICE ${p.no}\nPO #${o.id}\n${p.title}\n${p.qty} x ${p.price} USDC\nTotal ${unitsToUsdc(total(p))} USDC\n`;
    saveInvoice(`${p.file}-order-${o.id}.txt`, text);
    const h = createHash('sha256').update(text).digest('hex');
    const r = await esc.write('submit_invoice', [arg.address(WHO.agent), arg.u64(o.id), arg.bytes32(h), arg.i128(total(p))], WHO.agent);
    say(`#${o.id} agent submits the invoice`, r.hash);
    await again();
  }
  if (p.stop !== 'paid') return o;

  if (!o.supplier_approval) {
    say(`#${o.id} supplier approves this invoice`, (await esc.approveInvoice(who.supplier, o.id, o.invoice.invoice_hash, o.invoice.amount)).hash);
  }
  if (!o.paid) {
    const now = await esc.preview(o.id);
    if (now.verdict !== 1) throw new Error(`#${o.id}: the contract still holds the payment (codes ${now.codes.join(', ')})`);
    const receipt = createHash('sha256').update(JSON.stringify({ order: o.id, invoice: o.invoice.invoice_hash, by: who.agent })).digest('hex');
    say(`#${o.id} PAID: the agent asks, every check passes, ${unitsToUsdc(total(p))} USDC goes to the supplier`, (await esc.executePayment(who.agent, o.id, receipt)).hash);
    await again();
  }
  return o;
}

/** The Stellar CLI as our signer: it signs from its own key store, and we only read addresses. */
export function cliSigner() {
  const cli = (a, input) => execFileSync('stellar', a, { encoding: 'utf8', input, stdio: ['pipe', 'pipe', input ? 'inherit' : 'ignore'] }).trim();
  // Which CLI key holds which address. Only public addresses are read.
  const keys = new Map();
  for (const name of cli(['keys', 'ls']).split('\n').map((s) => s.trim()).filter(Boolean)) {
    try {
      keys.set(cli(['keys', 'address', name]), name);
    } catch {
      /* not a key we can read; skip it */
    }
  }
  const missing = ['buyer', 'supplier', 'receiver', 'rep', 'agent'].filter((k) => !keys.has(WHO[k]));
  if (missing.length) throw new Error(`The Stellar CLI has no key for: ${missing.map((k) => `${k} (${WHO[k]})`).join(', ')}. Nothing was sent.`);
  return { cli, keys, sign: async (tx, { address }) => cli(['tx', 'sign', '--sign-with-key', keys.get(address), '--network', 'testnet'], tx) };
}

/** Where seals and invoices are kept on this machine, and what `play` needs. */
export function localKit(onTx = () => {}) {
  const home = join(homedir(), '.local/share/ctp-stellar');
  const invoices = process.env.CTP_INVOICE_DIR || join(homedir(), 'ctp-invoices');
  [home, invoices].forEach((d) => mkdirSync(d, { recursive: true }));
  const sealFile = join(home, 'demo-seals.json');
  const seals = existsSync(sealFile) ? JSON.parse(readFileSync(sealFile, 'utf8')) : {};
  const by = Math.floor(Date.parse('2027-01-31T23:59:59+01:00') / 1000); // open while judges look

  return {
    home,
    by,
    seals,
    saveSeal: () => writeFileSync(sealFile, JSON.stringify(seals, null, 2), { mode: 0o600 }),
    saveInvoice: (name, text) => writeFileSync(join(invoices, name), text),
    say: (t, h) => {
      console.log(`✓ ${t}\n    ${TESTNET.explorer}/tx/${h}`);
      onTx(t, h);
    },
  };
}

async function main() {
  const { sign } = cliSigner();
  const esc = createEscrow({ ...TESTNET, sign });
  const kit = localKit();
  for (const p of PLAN) {
    const o = await play(esc, p, kit);
    console.log(`  #${o.id} ${p.title}: ${p.stop === 'accepted' ? 'accepted, waiting for the count' : 'counted and invoiced, waiting for the supplier to approve'}\n`);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().catch((e) => {
    const why = contractError(e);
    console.error(`\n${why?.name === 'NotEnoughBalance' ? `The buyer (${WHO.buyer}) needs more test USDC: https://faucet.circle.com` : String(e?.message ?? e).slice(0, 600)}\nIt is safe to run this again.\n`);
    process.exit(1);
  });
}
