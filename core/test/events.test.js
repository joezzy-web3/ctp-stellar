import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nativeToScVal, xdr } from '@stellar/stellar-sdk';
import { describeEvent } from '../src/events.js';

const decision = (verdict) =>
  describeEvent({
    topic: [xdr.ScVal.scvSymbol('decision'), nativeToScVal(1n, { type: 'u64' }), xdr.ScVal.scvU32(verdict)],
    value: nativeToScVal({ amount: 100000000n }),
    txHash: 'x',
  });

test('a payment decision reads its verdict from the event topics', () => {
  assert.equal(decision(1).words, 'Cleared and paid');
  assert.equal(decision(1).order_id, 1);
  assert.equal(decision(2).words, 'Held, nothing paid');
});
