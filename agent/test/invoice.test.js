import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { findInvoiceFor, invoicePath, parseInvoice, readInvoice, unitsToUsdc, usdcToUnits } from '../src/invoice.js';

test('USDC amounts convert exactly to 7-decimal units and back', () => {
  assert.equal(usdcToUnits('10.00'), '100000000');
  assert.equal(usdcToUnits('1,250.5'), '12505000000');
  assert.equal(usdcToUnits('0.0000001'), '1');
  assert.throws(() => usdcToUnits('ten'));
  assert.throws(() => usdcToUnits('1.00000001'));
  assert.equal(unitsToUsdc('100000000'), '10.00');
  assert.equal(unitsToUsdc('12505000000'), '1250.50');
});

test('reads the PO number and prefers the total line', () => {
  const p = parseInvoice('INV-7\nPO #12\nLine: 4 x 2.50 USDC\nTotal due: 10.00 USDC\n');
  assert.deepEqual(p, { order_id: 12, amount_usdc: '10.00', amount_units: '100000000' });
  assert.equal(parseInvoice('INV-0001\nPO #1\n10 units\n10.00 USDC\n').amount_units, '100000000');
  assert.equal(parseInvoice('no po here').order_id, null);
});

test('the fingerprint matches sha256sum of the file (order #1 on testnet)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'inv-'));
  writeFileSync(join(dir, 'invoice-1.txt'), 'INV-0001\nPO #1\n10 units\n10.00 USDC\n');
  assert.equal(readInvoice(dir, 'invoice-1.txt').hash, '40573c72c5bcbc134e3faec3ec171e38229e9044af56d0ad80ff7fd07a226adb');
});

test('files outside the invoice folder are refused', () => {
  const dir = mkdtempSync(join(tmpdir(), 'inv-'));
  for (const bad of ['../.env', '/etc/passwd', 'a/../../x', '.env', '..']) assert.throws(() => invoicePath(dir, bad), bad);
  assert.ok(invoicePath(dir, 'invoice-2.txt').endsWith('invoice-2.txt'));
});

test('finds the one invoice that names the order, refuses two', () => {
  const dir = mkdtempSync(join(tmpdir(), 'inv-'));
  writeFileSync(join(dir, 'a.txt'), 'PO #2\nTotal 5 USDC');
  writeFileSync(join(dir, 'b.txt'), 'PO #3\nTotal 7 USDC');
  assert.equal(findInvoiceFor(dir, 2).name, 'a.txt');
  assert.equal(findInvoiceFor(dir, 9), null);
  writeFileSync(join(dir, 'c.txt'), 'PO #2\nTotal 6 USDC');
  assert.throws(() => findInvoiceFor(dir, 2), /exactly one/);
});

test('a symbolic link in the invoice folder is refused, even one that looks like an invoice', async () => {
  const { mkdtempSync, writeFileSync, symlinkSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { readInvoice, listInvoices } = await import('../src/invoice.js');
  const dir = mkdtempSync(join(tmpdir(), 'inv-'));
  const outside = mkdtempSync(join(tmpdir(), 'secret-'));
  writeFileSync(join(outside, '.env'), 'CTP_AGENT_SECRET=SXXXX\n');
  symlinkSync(join(outside, '.env'), join(dir, 'invoice-9.txt'));
  writeFileSync(join(dir, 'invoice-1.txt'), 'PO #1\nTotal 10.00 USDC\n');
  assert.throws(() => readInvoice(dir, 'invoice-9.txt'), /links and folders are refused/);
  assert.deepEqual(listInvoices(dir), ['invoice-1.txt']);
  assert.equal(readInvoice(dir, 'invoice-1.txt').text.startsWith('PO #1'), true);
});
