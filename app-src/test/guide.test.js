import test from 'node:test';
import assert from 'node:assert/strict';
import { countsPage } from '../src/signer.js';
import { shell } from '../src/shell.js';
import { guideStartsShut } from '../src/util.js';

const st = (x = {}) => ({ orders: [], updatedAt: 1, escrow: 'C1', demoEscrow: 'C1', wallet: { address: null, onTestnet: true }, notes: {}, inputs: {}, lists: {}, explorer: '', ...x });

test('the guide starts shut on a phone and open on a computer', () => {
  assert.equal(guideStartsShut({ matchMedia: () => ({ matches: true }) }), true);
  assert.equal(guideStartsShut({ matchMedia: () => ({ matches: false }) }), false);
  assert.equal(guideStartsShut({}), false);
});

test('shut, the guide still says what the role is and offers a button to open it', () => {
  const html = shell(st({ guideHidden: true }), { role: 'buyer', page: '' }, '');
  assert.match(html, /aria-expanded="false"[^>]*aria-label="Show the guide"/);
  assert.doesNotMatch(html, /class="guide open"/);
});

test('with the guide shut, a counter is still told the count is blind', () => {
  assert.match(countsPage(st({ guideHidden: true })), /Nobody sees your number/);
});
