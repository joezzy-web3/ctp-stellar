import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nextStep } from '../src/decide.js';
import { contractError, explainPreview } from '../src/explain.js';
import { parseEnv } from '../src/config.js';

const me = 'GME';
const base = { agent: me, paid: false, refunded: false, accepted: true, invoice: null };

test('the loop steps through an order in order', () => {
  assert.equal(nextStep({ ...base, agent: 'GOTHER' }, me).step, 'skip');
  assert.equal(nextStep({ ...base, accepted: false }, me).step, 'wait');
  assert.equal(nextStep(base, me).step, 'invoice');
  assert.equal(nextStep({ ...base, invoice: { submitted_by: me } }, me).step, 'check');
  assert.equal(nextStep({ ...base, invoice: { submitted_by: 'GSUP' } }, me).step, 'wait');
  assert.equal(nextStep({ ...base, paid: true }, me).step, 'done');
  assert.equal(nextStep({ ...base, refunded: true }, me).step, 'done');
});

test('previews and errors read as plain words', () => {
  assert.deepEqual(explainPreview({ verdict: 2, codes: [5], paid: false, refunded: false }).reasons, [
    'the supplier has not approved this exact invoice for this exact amount',
  ]);
  assert.equal(explainPreview({ verdict: 1, codes: [] }).verdict, 'Cleared');
  const e = contractError(new Error('HostError: Error(Contract, #18)\nescalating'));
  assert.equal(e.name, 'InvoiceExists');
  assert.equal(contractError(new Error('timeout')), null);
});

test('.env parsing keeps values whole and skips comments', () => {
  assert.deepEqual(parseEnv('# c\nA=1\nB="x=y"\n\nC = z \nbad\n'), { A: '1', B: 'x=y', C: 'z' });
});
