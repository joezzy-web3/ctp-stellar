import assert from 'node:assert/strict';
import { test } from 'node:test';
import { follow, quietAccount } from '../src/wallet.js';
import { shell } from '../src/shell.js';
import { TESTNET } from '@ctp/core';

const G = TESTNET.readAccount;

test('looking at the active account never asks the wallet for permission', async () => {
  const asked = [];
  const K = (address) => ({
    selectedModule: { getAddress: async (p) => { asked.push(p); if (!address) throw new Error('not allowed'); return { address }; } },
    getNetwork: async () => ({ networkPassphrase: TESTNET.passphrase }),
    fetchAddress: () => assert.fail('fetchAddress opens a wallet window'),
  });
  assert.equal((await quietAccount(K(G))).address, G);
  assert.equal(await quietAccount(K(null)), null);
  assert.ok(asked.every((p) => p.skipRequestAccess === true));
  assert.doesNotMatch(follow.toString(), /fetchAddress/);
});

test('a locked wallet offers a reconnect button instead of opening windows', () => {
  const state = { orders: [], flash: null, escrow: TESTNET.escrow, demoEscrow: TESTNET.escrow, explorer: '', wallet: { address: G, onTestnet: true, silent: true } };
  assert.match(shell(state, { role: 'buyer', page: '' }, ''), /Reconnect wallet/);
});

test('a fingerprint account is never told to use a wallet', () => {
  const state = { orders: [], flash: null, escrow: TESTNET.escrow, demoEscrow: TESTNET.escrow, explorer: '', wallet: { address: 'C'.repeat(56), onTestnet: true, touch: true } };
  assert.doesNotMatch(shell(state, { role: 'signer', page: 'counts' }, ''), /right wallet/);
});
