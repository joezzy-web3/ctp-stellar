// Invoices: read only from the invoice folder, fingerprinted exactly as `sha256sum` would.
import { createHash } from 'node:crypto';
import { closeSync, fstatSync, lstatSync, openSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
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

/**
 * Reads one invoice. Only a regular file that really sits in the invoice folder: a symbolic link
 * (which could point at agent/.env or a key file) is refused, and the folder itself is resolved
 * to its real path first. The file is opened once and checked through that handle, so it can't
 * be swapped between the check and the read.
 */
export function readInvoice(dir, name) {
  const p = invoicePath(dir, name);
  const lst = lstatSync(p);
  if (lst.isSymbolicLink() || !lst.isFile()) throw new Error('not an invoice file (links and folders are refused)');
  const realRoot = realpathSync(resolve(dir));
  if (!realpathSync(p).startsWith(realRoot + sep)) throw new Error('that file is outside the invoice folder');
  const fd = openSync(p, 'r');
  try {
    const st = fstatSync(fd);
    if (!st.isFile() || st.size > MAX_BYTES || st.ino !== lst.ino) throw new Error('not an invoice file (missing, changed or over 1 MB)');
    const buf = readFileSync(fd);
    return { name, hash: createHash('sha256').update(buf).digest('hex'), text: buf.toString('utf8') };
  } finally {
    closeSync(fd);
  }
}

export function listInvoices(dir) {
  try {
    return readdirSync(resolve(dir)).filter((n) => {
      if (n.startsWith('.')) return false;
      const st = lstatSync(join(dir, n));
      return st.isFile() && !st.isSymbolicLink();
    });
  } catch {
    return [];
  }
}

export { parseInvoice, unitsToUsdc, usdcToUnits } from '@ctp/core';
import { parseInvoice } from '@ctp/core';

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
