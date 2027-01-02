// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import { reviewInstructionInventory } from '../dist/continuity/instruction-inventory.js';
const id = (n) => '12345678-1234-4234-8234-' + String(n).padStart(12, '0');
const identity = {
  ownerId: id(1),
  projectId: id(2),
  clientId: id(3),
  workspaceId: id(4),
  sourceRevision: 'a'.repeat(40),
};
const before = '2026-12-10T19:00:00.000Z';
const observed = {
  schemaVersion: 1,
  ...identity,
  observedAt: before,
  targetDirectory: ['src', 'fixture'],
  documents: [
    { directory: ['src', 'fixture'], status: 'unavailable', sha256: null },
    { directory: [], status: 'present', sha256: 'b'.repeat(64) },
  ],
};
const expected = { ...identity, asOf: '2026-12-10T19:01:00.000Z', maxAgeMs: 60000 };
const review = (patch = {}, scope = {}) =>
  reviewInstructionInventory({ ...observed, ...patch }, { ...expected, ...scope });

test('ordered ancestor report marks unobserved levels without treating them as missing', () => {
  const r = review();
  assert.deepEqual(r.documents, [
    { directory: [], status: 'present', sha256: 'b'.repeat(64) },
    { directory: ['src'], status: 'not_observed', sha256: null },
    { directory: ['src', 'fixture'], status: 'unavailable', sha256: null },
  ]);
  assert.equal(r.coverage, 'supplied_observations_only');
  assert.equal(r.manualReviewRequired, true);
  assert.equal(r.freshness, 'current_observation');
});
test('explicit missing observation and present hash stay distinct', () => {
  const r = review({
    documents: [
      { directory: ['src'], status: 'missing_observed', sha256: null },
      { directory: [], status: 'present', sha256: 'b'.repeat(64) },
    ],
  });
  assert.equal(r.documents[1].status, 'missing_observed');
  assert.equal(r.documents[2].status, 'not_observed');
});
test('source order cannot change the output order', () => {
  assert.deepEqual(review(), review({ documents: [...observed.documents].reverse() }));
});
test('stale metadata is explicit and mismatched scope is rejected', () => {
  assert.equal(review({}, { asOf: '2026-12-10T19:01:00.001Z' }).freshness, 'stale');
  for (const k of Object.keys(identity))
    assert.throws(() => review({}, { [k]: k === 'sourceRevision' ? 'e'.repeat(40) : id(99) }), /SCOPE/);
});
test('unrelated or duplicate directory references are rejected', () => {
  assert.throws(
    () => review({ documents: [{ directory: ['other'], status: 'present', sha256: 'b'.repeat(64) }] }),
    /INVALID_INSTRUCTION_INVENTORY/,
  );
  assert.throws(
    () => review({ documents: [observed.documents[1], observed.documents[1]] }),
    /INVALID_INSTRUCTION_INVENTORY/,
  );
});
test('directory labels are bounded and exclude private or ambiguous path components', () => {
  for (const dir of [
    ['..'],
    ['.'],
    ['.git'],
    ['.ssh'],
    ['.env'],
    ['C:'],
    ['a/b'],
    ['a\\b'],
    ['con'],
    ['a '],
    ['a.'],
    Array.from({ length: 17 }, () => 'src'),
  ])
    assert.throws(() => review({ targetDirectory: dir }), /INVALID_INSTRUCTION_INVENTORY/);
  assert.throws(
    () => review({ documents: [{ directory: ['.git'], status: 'unavailable', sha256: null }] }),
    /INVALID_INSTRUCTION_INVENTORY/,
  );
});
test('unsupported observations, malformed digests and raw instructions fail closed', () => {
  for (const doc of [
    { directory: [], status: 'present', sha256: null },
    { directory: [], status: 'unavailable', sha256: 'b'.repeat(64) },
    { directory: [], status: 'approved', sha256: null },
    { directory: [], status: 'present', sha256: 'bad' },
    { directory: [], status: 'present', sha256: 'b'.repeat(64), content: 'synthetic' },
  ])
    assert.throws(() => review({ documents: [doc] }), /INVALID_INSTRUCTION_INVENTORY/);
  assert.throws(() => review({ command: 'synthetic' }), /INVALID_INSTRUCTION_INVENTORY/);
});
test('timestamps, sparse inputs and accessors fail without evaluating getters', () => {
  assert.throws(() => review({ observedAt: '2026-02-30T00:00:00.000Z' }), /INVALID_INSTRUCTION_INVENTORY/);
  assert.throws(() => review({}, { asOf: '2026-12-10T18:59:59.999Z' }), /INVALID_INSTRUCTION_INVENTORY/);
  assert.throws(() => review({ documents: new Array(1) }), /INVALID_INSTRUCTION_INVENTORY/);
  let called = false;
  const x = { ...observed };
  Object.defineProperty(x, 'documents', {
    enumerable: true,
    get() {
      called = true;
      return [];
    },
  });
  assert.throws(() => reviewInstructionInventory(x, expected), /INVALID_INSTRUCTION_INVENTORY/);
  assert.equal(called, false);
});
