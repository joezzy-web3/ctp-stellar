import test from 'node:test';
import assert from 'node:assert/strict';
import { isSample } from '../src/util.js';

const o = { supplier: 'GSUP', receiver: 'GREC', approver: null, rep: 'GREP', agent: 'GAG', referee: 'GREF' };
const st = (address, x = {}) => ({ escrow: 'CDEMO', demoEscrow: 'CDEMO', admin: 'GBUY', orders: [o], wallet: { address }, ...x });

test('a visitor is told the demo orders are samples; the people on them are not', () => {
  assert.equal(isSample(st(null)), true, 'no wallet');
  assert.equal(isSample(st('GNEW')), true, 'a wallet no order names');
  assert.equal(isSample(st('GSUP')), false);
  assert.equal(isSample(st('GBUY')), false);
  assert.equal(isSample(st(null, { escrow: 'CMINE' })), false, 'someone’s own escrow is never called a sample');
});
