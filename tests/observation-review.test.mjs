// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { encodeCheckpoint } from '../dist/continuity/checkpoint-format.js';
import { encodeReceipt } from '../dist/continuity/audit-receipt.js';
import { reviewOperationObservation } from '../dist/continuity/observation-review.js';

const id = (n) => '12345678-1234-4234-8234-' + String(n).padStart(12, '0');
const scope = { ownerId: id(1), projectId: id(2), clientId: id(3), workspaceId: id(4) };
const rev = 'a'.repeat(40);
const bytes = Buffer.from('Synthetic reviewed evidence only');
const sha = (v) => createHash('sha256').update(v).digest('hex');
const evidence = { id: id(9), sha256: sha(bytes) };
const expected = {
  ...scope,
  taskId: id(5),
  receiptId: id(6),
  operationId: id(7),
  sessionId: id(8),
  sourceRevision: rev,
  contractSha256: 'b'.repeat(64),
};
const receipt = (patch = {}) =>
  encodeReceipt({
    schemaVersion: 1,
    ...scope,
    receiptId: expected.receiptId,
    operationId: expected.operationId,
    sessionId: expected.sessionId,
    sourceRevision: rev,
    contractSha256: expected.contractSha256,
    observedAt: '2026-12-10T19:00:00.000Z',
    outcome: 'observed_success',
    elapsedMs: 25,
    evidenceId: evidence.id,
    evidenceSha256: evidence.sha256,
    ...patch,
  });
const checkpoint = (patch = {}) =>
  encodeCheckpoint({
    schemaVersion: 1,
    workspaceId: scope.workspaceId,
    taskId: expected.taskId,
    sourceRevision: rev,
    recordedAt: '2026-12-10T19:01:00.000Z',
    status: 'completed_observed',
    evidence: [evidence],
    ...patch,
  });
const input = (p = {}) => ({
  expected,
  checkpoint: checkpoint(),
  receipt: receipt(),
  evidenceBytes: bytes,
  ...p,
});

test('matching completion labels and linked bytes establish only consistent historical metadata', () => {
  const r = reviewOperationObservation(input());
  assert.equal(r.state, 'consistent_observation');
  assert.equal(r.checkpointStatus, 'completed_observed');
  assert.equal(r.receiptOutcome, 'observed_success');
  assert.deepEqual(r.reasons, []);
  assert.equal(r.manualReviewRequired, true);
  assert.equal(r.accepted, false);
});

test('cancellation and failure observations remain distinct and do not imply cleanup or acceptance', () => {
  for (const [status, outcome] of [
    ['cancelled_observed', 'observed_cancelled'],
    ['failed_observed', 'observed_failure'],
  ]) {
    const r = reviewOperationObservation(
      input({ checkpoint: checkpoint({ status }), receipt: receipt({ outcome }) }),
    );
    assert.equal(r.state, 'consistent_observation');
    assert.equal(r.receiptOutcome, outcome);
    assert.equal(r.accepted, false);
  }
});

test('unknown receipt and nonterminal checkpoint remain unresolved', () => {
  const unknown = receipt({ outcome: 'unknown', elapsedMs: null, evidenceId: null, evidenceSha256: null });
  const r = reviewOperationObservation(input({ receipt: unknown, evidenceBytes: null }));
  assert.equal(r.state, 'needs_reconciliation');
  assert.ok(r.reasons.includes('receipt_outcome_unknown'));
  assert.ok(r.reasons.includes('receipt_evidence_missing'));
  const running = reviewOperationObservation(input({ checkpoint: checkpoint({ status: 'in_progress' }) }));
  assert.equal(running.state, 'needs_reconciliation');
  assert.ok(running.reasons.includes('checkpoint_nonterminal'));
});

test('denial is not converted into completed or cancelled status', () => {
  const denied = reviewOperationObservation(
    input({
      receipt: receipt({ outcome: 'observed_denied' }),
      checkpoint: checkpoint({ status: 'needs_reconciliation' }),
    }),
  );
  assert.equal(denied.state, 'needs_reconciliation');
  assert.ok(denied.reasons.includes('receipt_denied'));
  const conflict = reviewOperationObservation(input({ receipt: receipt({ outcome: 'observed_denied' }) }));
  assert.equal(conflict.state, 'conflicting_observation');
  assert.ok(conflict.reasons.includes('terminal_status_conflict'));
});

test('conflicting terminal observations are not silently reconciled', () => {
  const r = reviewOperationObservation(input({ receipt: receipt({ outcome: 'observed_cancelled' }) }));
  assert.equal(r.state, 'conflicting_observation');
  assert.ok(r.reasons.includes('terminal_status_conflict'));
  assert.equal(r.accepted, false);
});

test('missing reference and missing bytes remain explicit', () => {
  const r = reviewOperationObservation(
    input({ checkpoint: checkpoint({ evidence: [{ id: id(99), sha256: sha(bytes) }] }) }),
  );
  assert.equal(r.state, 'needs_reconciliation');
  assert.ok(r.reasons.includes('checkpoint_evidence_missing'));
  const noBytes = reviewOperationObservation(input({ evidenceBytes: null }));
  assert.equal(noBytes.state, 'needs_reconciliation');
  assert.ok(noBytes.reasons.includes('evidence_bytes_missing'));
});

test('conflicting evidence digest or mismatched supplied bytes is flagged', () => {
  const r = reviewOperationObservation(
    input({ checkpoint: checkpoint({ evidence: [{ id: evidence.id, sha256: 'c'.repeat(64) }] }) }),
  );
  assert.equal(r.state, 'conflicting_observation');
  assert.ok(r.reasons.includes('evidence_reference_conflict'));
  const changed = reviewOperationObservation(
    input({ evidenceBytes: Buffer.from('Different synthetic bytes') }),
  );
  assert.equal(changed.state, 'conflicting_observation');
  assert.ok(changed.reasons.includes('evidence_bytes_mismatch'));
});

test('a receipt observed after the checkpoint is flagged for reconciliation', () => {
  const r = reviewOperationObservation(
    input({ receipt: receipt({ observedAt: '2026-12-10T19:02:00.000Z' }) }),
  );
  assert.equal(r.state, 'needs_reconciliation');
  assert.ok(r.reasons.includes('receipt_newer_than_checkpoint'));
});

test('wrong scope, task, receipt, operation, session, source revision or contract fail closed', () => {
  for (const key of [
    'ownerId',
    'projectId',
    'clientId',
    'workspaceId',
    'taskId',
    'receiptId',
    'operationId',
    'sessionId',
  ]) {
    assert.throws(
      () => reviewOperationObservation(input({ expected: { ...expected, [key]: id(99) } })),
      /SCOPE/,
    );
  }
  for (const key of ['sourceRevision', 'contractSha256']) {
    assert.throws(
      () =>
        reviewOperationObservation(
          input({ expected: { ...expected, [key]: 'c'.repeat(key === 'sourceRevision' ? 40 : 64) } }),
        ),
      /SCOPE/,
    );
  }
});

test('tampered encoded records fail existing integrity verification', () => {
  assert.throws(
    () => reviewOperationObservation(input({ receipt: { ...receipt(), sha256: '0'.repeat(64) } })),
    /INTEGRITY/,
  );
  assert.throws(
    () => reviewOperationObservation(input({ checkpoint: { ...checkpoint(), sha256: '0'.repeat(64) } })),
    /INTEGRITY/,
  );
});

test('strict shape refuses raw commands, permissions, strings and oversized evidence', () => {
  for (const extra of [{ command: 'synthetic' }, { permissions: ['read'] }, { result: 'synthetic' }])
    assert.throws(() => reviewOperationObservation(input(extra)), /INVALID_OBSERVATION_REVIEW/);
  assert.throws(
    () => reviewOperationObservation(input({ evidenceBytes: 'synthetic' })),
    /INVALID_OBSERVATION_REVIEW/,
  );
  assert.throws(
    () => reviewOperationObservation(input({ evidenceBytes: Buffer.alloc(1048577) })),
    /INVALID_OBSERVATION_REVIEW/,
  );
});

test('accessor fields are rejected without running the getter', () => {
  let called = false;
  const x = input();
  Object.defineProperty(x, 'receipt', {
    enumerable: true,
    get() {
      called = true;
      return receipt();
    },
  });
  assert.throws(() => reviewOperationObservation(x), /INVALID_OBSERVATION_REVIEW/);
  assert.equal(called, false);
});
