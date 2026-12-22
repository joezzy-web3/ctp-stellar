import test from 'node:test';
import assert from 'node:assert/strict';

const S = 'GDOZXEEIFQWJU3XXJBMH2IYCTC5IKHXSHG5FOWDN3VNUS77B4EYORAJ3';
const mem = new Map();
globalThis.localStorage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: (k) => mem.delete(k) };
const { lastFourMatch, readForm, saveSent, secondsLeft, sendLine, sendPage } = await import('../src/sendout.js');
const { allSends, archiveSent, pastSends, sendsCsv, transfersPage } = await import('../src/sendout.js');

const TO = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
const order = { id: 1, paid: true, supplier: S, amount: '100000000' };
const state = (x = {}) => ({ escrow: 'C1', explorer: 'https://e', orders: [order], wallet: { address: S, supplier: { payout: S } }, inputs: { 'send-to': TO, 'send-amount': '10' }, send: { order: 1, chain: 'base', to: TO, quote: null, balance: 250000000n }, ...x });

test('only the wallet that was paid gets the button', () => {
  assert.match(sendLine(state(), order), /Send to another chain/);
  assert.equal(sendLine(state(), { ...order, paid: false }), '');
  assert.equal(sendLine(state({ wallet: { address: 'GOTHER' } }), order), '');
  assert.match(sendLine(state({ wallet: { address: S, supplier: { payout: 'GPAYOUTPAYOUT' } } }), order), /up to that wallet/);
});

test('the form needs a good address and an amount the wallet holds', () => {
  assert.equal(readForm(state()).ok, true);
  assert.match(readForm(state({ inputs: { 'send-to': TO, 'send-amount': '26' } })).why, /holds 25\.00/);
  assert.equal(readForm(state({ inputs: { 'send-to': '0x1', 'send-amount': '1' } })).ok, false);
});

test('the preview shows what arrives and waits for the last four characters', () => {
  const s = state();
  s.send.quote = { chain: 'base', amount: 100000000n, fee: 524270n, receives: 99475730n, at: Date.now() };
  const html = sendPage(s);
  assert.match(html, /9\.947573/);
  assert.match(html, /data-act="send-go"[^>]*disabled/);
  s.inputs['send-last4'] = 'eaed';
  assert.ok(lastFourMatch(s));
  assert.doesNotMatch(sendPage(s), /data-act="send-go"[^>]*disabled/);
  s.send.quote.at -= 61_000;
  assert.equal(secondsLeft(s.send.quote), 0);
  assert.doesNotMatch(sendPage(s), /send-go/);
});

test('an order already sent shows its transfer, never the form', () => {
  const s = state();
  saveSent('C1', 1, { chain: 'base', to: TO, amount: '100000000', receives: '99475730', burnTx: 'b'.repeat(64), state: 'attesting' });
  assert.match(sendPage(s), /On its way to Base/);
  assert.doesNotMatch(sendPage(s), /send-preview|send-go/);
  assert.match(sendLine(s, order), /follow it/);
});

test('no chain is picked by default, and nothing goes on without one', () => {
  const s = state();
  s.send.chain = null;
  assert.equal(readForm(s).ok, false);
  const html = sendPage({ ...s, escrow: 'C2' });
  assert.match(html, /Pick a chain first/);
  assert.doesNotMatch(html, /aria-pressed="true"/);
});

test('sending more keeps the finished transfer and its links', () => {
  const r = { chain: 'ethereum', to: TO, amount: '10000000', receives: '9499020', burnTx: 'd'.repeat(64), destTx: `0x${'e'.repeat(64)}`, state: 'done' };
  saveSent('C3', 1, r);
  archiveSent('C3', 1);
  assert.deepEqual(pastSends('C3', 1), [r]);
  assert.match(sendPage({ ...state(), escrow: 'C3' }), /Earlier sends[\s\S]*0\.949902 USDC to Ethereum[\s\S]*sepolia\.etherscan\.io/);
});

test('the log holds every send from this wallet, newest first, and downloads safely', () => {
  const orders = [{ ...order, title: '=HYPERLINK("x")' }, { ...order, id: 2, title: 'Rice' }, { ...order, id: 3, supplier: 'GOTHER' }];
  const s = { ...state(), escrow: 'C4', orders };
  const rec = (at, x = {}) => ({ chain: 'arbitrum', to: TO, amount: '10000000', receives: '9231910', burnTx: 'a'.repeat(64), destTx: `0x${'b'.repeat(64)}`, state: 'done', at, ...x });
  saveSent('C4', 1, rec(100));
  archiveSent('C4', 1);
  saveSent('C4', 1, rec(300, { destTx: null, state: 'delivering' }));
  saveSent('C4', 2, rec(200));
  saveSent('C4', 3, rec(400));
  assert.deepEqual(allSends(s).map((r) => [r.order, r.at]), [[1, 300], [2, 200], [1, 100]]);
  const html = transfersPage(s);
  assert.match(html, /3 transfers[\s\S]*On its way[\s\S]*Arrived/);
  assert.match(html, /sepolia\.arbiscan\.io/);
  const csv = sendsCsv(s).split('\r\n');
  assert.equal(csv.length, 4);
  assert.match(csv[1], /"'=HYPERLINK\(""x""\)"/);
});

test('every chain has its logo file', async () => {
  const { existsSync } = await import('node:fs');
  const html = sendPage({ ...state(), escrow: 'C5' });
  const files = [...html.matchAll(/src="(\/assets\/chains\/[^"]+)"/g)].map((m) => m[1]);
  assert.equal(files.length, 6);
  for (const f of files) assert.ok(existsSync(new URL(`../../web${f}`, import.meta.url)), f);
});
