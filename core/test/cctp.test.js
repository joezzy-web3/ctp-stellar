import test from 'node:test';
import assert from 'node:assert/strict';
import { scValToNative } from '@stellar/stellar-sdk';
import { CCTP, CHAINS, TESTNET, burnArgs, checkDestination, checksumAddress, createSendOut, quoteFresh, quoteSendOut, sendOutStatus, show, toUnits } from '../src/index.js';

const TO = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed'; // from the EIP-55 examples
const fees = (row) => async () => Response.json([{ finalityThreshold: 1000, minimumFee: 9, forwardFee: { med: 1 } }, { finalityThreshold: 2000, ...row }]);

test('destination: checksums, typos, Stellar addresses and burn addresses', () => {
  for (const a of [TO, '0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359', '0xdbF03B407c01E7cD3CBea99509d93f8DDDC8C6FB']) assert.equal(checksumAddress(a.toLowerCase()), a);
  assert.deepEqual(checkDestination(` ${TO} `), { ok: true, address: TO, warn: null });
  assert.match(checkDestination(TO.replace('5aA', '5aB')).why, /typo/);
  assert.match(checkDestination(TO.toLowerCase()).warn, /no typo check/);
  assert.match(checkDestination(TESTNET.earnAddress).why, /Stellar address/);
  for (const bad of ['', '0x12', `0x${'0'.repeat(40)}`, `0x${'0'.repeat(36)}dEaD`]) assert.equal(checkDestination(bad).ok, false);
});

test('amounts: six decimals, shown without rounding up', () => {
  assert.equal(toUnits('1'), 10_000_000n);
  assert.equal(toUnits('0.000001'), 10n);
  for (const bad of ['1.0000001', '-1', '1e3', '', '1,5']) assert.throws(() => toUnits(bad), /at most 6/);
  assert.equal(show(19_999_999n), '1.999999');
  assert.equal(show(10_000_000n), '1.00');
});

test('quote: the standard-transfer row, both fees, and what arrives', async () => {
  const q = await quoteSendOut({ chain: 'base', amount: 100_000_000n, fetchFn: fees({ minimumFee: 0, forwardFee: { med: 57543 } }), now: () => 5 });
  assert.deepEqual([q.fee, q.receives, q.at], [575_430n, 99_424_570n, 5]);
  const b = await quoteSendOut({ chain: 'base', amount: 100_000_000n, fetchFn: fees({ minimumFee: 1.3, forwardFee: { medium: 0 } }) });
  assert.equal(b.fee, 13_000n); // 1.3 basis points of 10 USDC
  await assert.rejects(quoteSendOut({ chain: 'base', amount: 100_000n, fetchFn: fees({ minimumFee: 0, forwardFee: { med: 57543 } }) }), /Too small/);
  await assert.rejects(quoteSendOut({ chain: 'base', amount: 100n, fetchFn: fees({ minimumFee: 0 }) }), /shape/);
  await assert.rejects(quoteSendOut({ chain: 'mars', amount: 100n }), /Pick a chain/);
  assert.ok(quoteFresh({ at: 0 }, 59_999) && !quoteFresh({ at: 0 }, 60_000));
});

test('burn: every argument, in the contract’s order', () => {
  const quote = { chain: 'base', amount: 100_000_000n, fee: 575_430n };
  const a = burnArgs({ from: TESTNET.earnAddress, quote, to: TO }).map(scValToNative);
  const h = (b) => Buffer.from(b).toString('hex');
  assert.deepEqual([a[0], a[1], a[2], a[4], a[6], a[7]], [TESTNET.earnAddress, 100_000_000n, 6, TESTNET.usdc, 575_430n, 2000]);
  assert.equal(h(a[3]), '0'.repeat(24) + TO.slice(2).toLowerCase());
  assert.equal(h(a[5]), '00'.repeat(32));
  assert.equal(Buffer.from(a[8]).subarray(0, 12).toString(), 'cctp-forward');
  assert.equal(a[8].length, 32);
  assert.throws(() => burnArgs({ from: TESTNET.earnAddress, quote, to: '0x1' }), /full address/);
});

test('an old price is never signed', async () => {
  let signed = 0;
  const out = createSendOut({ server: {}, sign: async () => signed++ });
  await assert.rejects(out.burn(TESTNET.earnAddress, { chain: 'base', amount: 10n, fee: 0n, at: 0 }, TO), /over a minute old/);
  assert.equal(signed, 0);
});

test('status: from attesting to a link on the other chain', async () => {
  const at = (body, status = 200) => sendOutStatus({ hash: 'ab', chain: 'base', fetchFn: async (u) => { assert.equal(u, `${CCTP.iris}/v2/messages/27?transactionHash=ab`); return Response.json(body, { status }); } });
  assert.equal((await at({}, 404)).state, 'attesting');
  assert.equal((await at({ messages: [{ status: 'pending_confirmations' }] })).state, 'attesting');
  assert.equal((await at({ messages: [{ status: 'complete' }] })).state, 'delivering');
  assert.equal((await at({ messages: [{ status: 'complete', forwardState: 'FAILED' }] })).state, 'failed');
  const tx = `0x${'c'.repeat(64)}`;
  assert.equal((await at({ messages: [{ status: 'complete', forwardTxHash: tx }] })).href, `https://sepolia.basescan.org/tx/${tx}`);
});

test('every chain burns to its own CCTP domain', () => {
  const want = { base: 6, ethereum: 0, arbitrum: 3, avalanche: 1, optimism: 2, polygon: 7 };
  assert.deepEqual(Object.keys(CHAINS), Object.keys(want));
  for (const [chain, domain] of Object.entries(want)) {
    assert.equal(scValToNative(burnArgs({ from: TESTNET.earnAddress, quote: { chain, amount: 10n, fee: 0n }, to: TO })[2]), domain);
    assert.match(CHAINS[chain].explorer, /^https:\/\//);
  }
});
