// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import { reviewContextBudget } from '../dist/continuity/context-budget.js';
const id = (n) => '12345678-1234-4234-8234-' + String(n).padStart(12, '0');
const identity = { accountId: id(1), modelId: id(2), sourceId: id(3), sourceRevision: 'a'.repeat(40) };
const measured = (count) => ({ count, basis: 'measured' });
const estimated = (count) => ({ count, basis: 'estimated' });
const unknown = { count: null, basis: 'unknown' };
const observation = {
  schemaVersion: 1,
  ...identity,
  observedAt: '2026-12-10T19:00:00.000Z',
  window: measured(1000),
  input: measured(700),
  reserved: measured(100),
  evidenceSha256: 'b'.repeat(64),
};
const expected = { ...identity, asOf: '2026-12-10T19:01:00.000Z', maxAgeMs: 60000 };
const review = (patch = {}, scope = {}) =>
  reviewContextBudget({ ...observation, ...patch }, { ...expected, ...scope });

test('reported budget arithmetic includes explicitly supplied reserve', () => {
  const r = review();
  assert.equal(r.totalTokens, 800);
  assert.equal(r.remainingTokens, 200);
  assert.equal(r.basis, 'measured');
  assert.equal(r.status, 'within_reported_limit');
  assert.equal(r.freshness, 'current_observation');
  assert.equal(r.manualReviewRequired, true);
});
test('exact and over-limit counts remain distinct', () => {
  assert.equal(review({ input: measured(900) }).status, 'at_reported_limit');
  const r = review({ input: measured(950) });
  assert.equal(r.remainingTokens, -50);
  assert.equal(r.status, 'over_reported_limit');
});
test('estimate in any input propagates to result', () => {
  for (const k of ['window', 'input', 'reserved']) {
    const r = review({ [k]: estimated(observation[k].count) });
    assert.equal(r.basis, 'estimated');
    assert.equal(r.remainingTokens, 200);
  }
});
test('unknown inputs are never treated as zero or fully available', () => {
  for (const k of ['window', 'input', 'reserved']) {
    const r = review({ [k]: unknown });
    assert.equal(r.remainingTokens, null);
    assert.equal(r.status, 'unknown');
    assert.equal(r.basis, 'unknown');
  }
  assert.equal(review({ window: unknown }).totalTokens, 800);
  assert.equal(review({ reserved: measured(0), input: measured(0) }).remainingTokens, 1000);
});
test('stale observations do not provide current remaining capacity', () => {
  const r = review({}, { asOf: '2026-12-10T19:01:00.001Z' });
  assert.equal(r.freshness, 'stale');
  assert.equal(r.remainingTokens, null);
  assert.equal(r.status, 'unknown');
  assert.equal(r.totalTokens, 800);
});
test('future observations or invalid times fail closed', () => {
  assert.throws(() => review({}, { asOf: '2026-12-10T18:59:59.999Z' }), /INVALID_CONTEXT_BUDGET/);
  for (const patch of [{ observedAt: '2026-02-30T00:00:00.000Z' }, { observedAt: '2026-12-10T19:00:00Z' }])
    assert.throws(() => review(patch), /INVALID_CONTEXT_BUDGET/);
  assert.throws(() => review({}, { maxAgeMs: -1 }), /INVALID_CONTEXT_BUDGET/);
});
test('mismatched account, model, source and revision fail closed', () => {
  for (const k of ['accountId', 'modelId', 'sourceId', 'sourceRevision']) {
    assert.throws(() => review({}, { [k]: k === 'sourceRevision' ? 'f'.repeat(40) : id(99) }), /SCOPE/);
  }
});
test('invalid count and basis combinations are rejected', () => {
  for (const x of [
    measured(-1),
    measured(1.1),
    measured(NaN),
    measured(Infinity),
    measured(1000000001),
    measured(null),
    { count: 5, basis: 'unknown' },
    { count: 1, basis: 'invented' },
  ]) {
    assert.throws(() => review({ input: x }), /INVALID_CONTEXT_BUDGET/);
  }
  assert.throws(() => review({ window: measured(0) }), /INVALID_CONTEXT_BUDGET/);
});
test('strict shape excludes prompts, credentials, instructions, and accessors', () => {
  for (const patch of [
    { schemaVersion: 2 },
    { prompt: 'synthetic' },
    { token: 'synthetic' },
    { permissions: ['read'] },
    { evidenceSha256: 'bad' },
  ])
    assert.throws(() => review(patch), /INVALID_CONTEXT_BUDGET/);
  let called = false;
  const input = { ...observation };
  Object.defineProperty(input, 'input', {
    enumerable: true,
    get() {
      called = true;
      return measured(7);
    },
  });
  assert.throws(() => reviewContextBudget(input, expected), /INVALID_CONTEXT_BUDGET/);
  assert.equal(called, false);
});
test('result has no routing, authorization or execution decision', () => {
  const r = review();
  assert.deepEqual(
    Object.keys(r).sort(),
    [
      'basis',
      'freshness',
      'manualReviewRequired',
      'remainingTokens',
      'status',
      'totalTokens',
      'totalBasis',
    ].sort(),
  );
  assert.equal(review().manualReviewRequired, true);
});

test('historical total provenance is independent of the reported window provenance', () => {
  const estimatedWindow = review({ window: estimated(1000) });
  assert.equal(estimatedWindow.totalBasis, 'measured');
  assert.equal(estimatedWindow.basis, 'estimated');
  for (const key of ['input', 'reserved']) {
    const r = review({ [key]: estimated(observation[key].count) });
    assert.equal(r.totalTokens, 800);
    assert.equal(r.totalBasis, 'estimated');
    assert.equal(r.basis, 'estimated');
  }
});

test('known historical totals retain their supplied provenance without a known window', () => {
  for (const input of [measured(700), estimated(700)]) {
    const r = review({ window: unknown, input });
    assert.equal(r.totalTokens, 800);
    assert.equal(r.totalBasis, input.basis);
    assert.equal(r.remainingTokens, null);
    assert.equal(r.basis, 'unknown');
    assert.equal(r.status, 'unknown');
  }
});

test('stale observations retain historical total provenance but never current remaining capacity', () => {
  for (const reserved of [measured(100), estimated(100)]) {
    const r = review({ reserved }, { asOf: '2026-12-10T19:01:00.001Z' });
    assert.equal(r.totalTokens, 800);
    assert.equal(r.totalBasis, reserved.basis);
    assert.equal(r.freshness, 'stale');
    assert.equal(r.remainingTokens, null);
    assert.equal(r.basis, 'unknown');
    assert.equal(r.status, 'unknown');
  }
});

test('unknown totals stay unknown while measured and estimated zero remain distinguishable', () => {
  for (const key of ['input', 'reserved']) {
    const r = review({ [key]: unknown });
    assert.equal(r.totalTokens, null);
    assert.equal(r.totalBasis, 'unknown');
    assert.equal(r.remainingTokens, null);
  }
  for (const input of [measured(0), estimated(0)]) {
    const r = review({ input, reserved: measured(0) });
    assert.equal(r.totalTokens, 0);
    assert.equal(r.totalBasis, input.basis);
    assert.equal(r.remainingTokens, 1000);
    assert.equal(r.manualReviewRequired, true);
  }
});
