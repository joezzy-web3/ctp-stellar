// Invoices: read only from the invoice folder, fingerprinted exactly as `sha256sum` would.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { basename, join, resolve, sep } from 'node:path';

const MAX_BYTES = 1_000_000;

/** Resolves a file name inside the invoice folder. Paths that leave the folder are refused. */
export function invoicePath(dir, name) {
  const root = resolve(dir);
  if (basename(name) !== name || name.startsWith('.')) throw new Error('give a file name inside the invoice folder');
  const p = resolve(root, name);
  if (!p.startsWith(root + sep)) throw new Error('that file is outside the invoice folder');
  return p;
}

export function readInvoice(dir, name) {
  const p = invoicePath(dir, name);
  const st = statSync(p);
  if (!st.isFile() || st.size > MAX_BYTES) throw new Error('not an invoice file (missing or over 1 MB)');
  const buf = readFileSync(p);
  return { name, hash: createHash('sha256').update(buf).digest('hex'), text: buf.toString('utf8') };
}

export function listInvoices(dir) {
  try {
    return readdirSync(resolve(dir)).filter((n) => !n.startsWith('.') && statSync(join(dir, n)).isFile());
  } catch {
    return [];
  }
}

/** "10.00" USDC -> "100000000" (7 decimals), exact, no floating point. */
export function usdcToUnits(s) {
  const m = String(s).trim().replace(/,/g, '').match(/^(\d+)(?:\.(\d{1,7}))?$/);
  if (!m) throw new Error(`not a USDC amount: ${s}`);
  return (BigInt(m[1]) * 10_000_000n + BigInt((m[2] ?? '').padEnd(7, '0') || '0')).toString();
}

export function unitsToUsdc(u) {
  const n = BigInt(u);
  const frac = (n % 10_000_000n).toString().padStart(7, '0').replace(/0+$/, '');
  return `${n / 10_000_000n}${frac ? '.' + frac.padEnd(2, '0') : '.00'}`;
}

/**
 * Scripted reading: the PO number and the total in USDC. Plain rules, no model.
 * A total line wins over any other USDC figure; with no total line, the last USDC figure counts.
 */
export function parseInvoice(text) {
  const po = text.match(/\bPO\s*(?:#|no\.?|number)?\s*:?\s*(\d+)/i);
  const total = text.match(/\btotal\b[^\n\d]*([\d,]+(?:\.\d+)?)\s*USDC/i);
  const all = [...text.matchAll(/([\d,]+(?:\.\d+)?)\s*USDC/gi)];
  const amount = total?.[1] ?? all.at(-1)?.[1];
  return {
    order_id: po ? Number(po[1]) : null,
    amount_usdc: amount ?? null,
    amount_units: amount ? usdcToUnits(amount) : null,
  };
}

/** The invoice in the folder for this order, if exactly one names it. */
export function findInvoiceFor(dir, orderId) {
  const hits = listInvoices(dir)
    .map((n) => {
      try {
        const inv = readInvoice(dir, n);
        return { ...inv, parsed: parseInvoice(inv.text) };
      } catch {
        return null;
      }
    })
    .filter((x) => x && x.parsed.order_id === orderId);
  if (hits.length > 1) throw new Error(`${hits.length} invoices name PO #${orderId}; leave exactly one in the folder`);
  return hits[0] ?? null;
}
