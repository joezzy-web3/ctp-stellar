import test from 'node:test';
import assert from 'node:assert/strict';

const kept = new Map();
globalThis.localStorage = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, String(v)), removeItem: (k) => kept.delete(k) };
globalThis.location ??= { origin: 'https://x' };
const { escrowsPage, rememberEscrow } = await import('../src/escrows.js');

const ID = `CA5B${'A'.repeat(48)}WWEC`;
const st = (x = {}) => ({ orders: [], escrow: 'CDEMO', demoEscrow: 'CDEMO', wallet: { address: 'GA', onTestnet: true }, notes: {}, inputs: {}, ...x });

test('the bin asks first, and says the escrow stays on Stellar', () => {
  rememberEscrow('GA', ID, 'My escrow');
  const list = escrowsPage(st());
  assert.match(list, /data-act="forget-ask"/);
  assert.doesNotMatch(list, /data-act="forget-escrow"/);
  const ask = escrowsPage(st({ removing: ID }));
  assert.match(ask, /stay on Stellar/);
  assert.ok(ask.includes(`<code class="mono">${ID}</code>`));
  assert.match(ask, /data-act="forget-cancel"/);
  assert.match(ask, /data-act="forget-escrow"/);
});

test('the demo escrow can’t be renamed or removed', () => {
  assert.doesNotMatch(escrowsPage(st({ wallet: { address: 'GB', onTestnet: true }, removing: 'CDEMO' })), /forget-|data-act="rename"/);
});
