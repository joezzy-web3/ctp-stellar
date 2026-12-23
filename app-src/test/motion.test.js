import test from 'node:test';
import assert from 'node:assert/strict';
import { elapsed } from '../src/motion.js';
import { signButton, signStage } from '../src/util.js';

test('a move survives repaints: it starts on a change, carries on, then settles', () => {
  const memo = {};
  assert.equal(elapsed(memo, 'tab', 'buyer', 0, 400), null, 'nothing moves on first sight');
  assert.equal(elapsed(memo, 'tab', 'agent', 100, 400), 0);
  assert.equal(elapsed(memo, 'tab', 'agent', 300, 400), 200, 'a repaint half way carries on');
  assert.equal(elapsed(memo, 'tab', 'agent', 900, 400), null);
  assert.equal(elapsed(memo, 'trace', '2', 900, 400, { greet: true }), 0, 'unless it greets');
});

test('a signing button says done only for the action that was confirmed', () => {
  assert.equal(signStage({ busy: 'approve-1', done: null }, 'approve-1'), 'busy');
  assert.equal(signStage({ busy: 'approve-1', done: 'approve-1' }, 'approve-1'), 'done');
  assert.equal(signStage({ busy: 'approve-1', done: 'approve-1' }, 'approve-2'), 'ask');
});

test('a signing button can be pressed only while it asks, and its words are escaped', () => {
  const b = (stage, x = {}) => signButton({ name: 'n', stage, attrs: 'data-act="seal"', ask: '<b>', busy: 'Waiting', done: 'Sealed', ...x });
  assert.match(b('ask'), /&lt;b&gt;/);
  assert.doesNotMatch(b('ask'), /disabled/);
  for (const html of [b('busy'), b('done'), b('ask', { ok: false })]) assert.match(html, /disabled/);
});
