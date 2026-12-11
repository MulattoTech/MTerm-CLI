// SPDX-License-Identifier: MIT
// Test-only two-process recovery of synthetic metadata; no production paths or tool calls.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { WorkspaceMetadataStore } from '../../dist/continuity/workspace-record.js';
import { CheckpointArchive } from '../../dist/continuity/checkpoint-archive.js';
import { AuditReceiptStore, encodeReceipt } from '../../dist/continuity/audit-receipt.js';
import { encodeCheckpoint } from '../../dist/continuity/checkpoint-format.js';
import { ProjectDecisionStore, encodeDecision } from '../../dist/continuity/project-decision.js';
import { buildTaskbook, verifyTaskbookSources } from '../../dist/continuity/taskbook.js';
import { reviewOperationObservation } from '../../dist/continuity/observation-review.js';

const id = (n) => '12345678-1234-4234-8234-' + String(n).padStart(12, '0');
const sha = (data) => createHash('sha256').update(data).digest('hex');
const tenant = { ownerId: id(1), projectId: id(2), clientId: id(3) };
const scope = { ...tenant, workspaceId: id(4) };
const revision = 'a'.repeat(40);
const at = '2026-12-10T19:00:00.000Z';
const bytes = Buffer.from('Synthetic receipt only');
const evidence = { id: id(8), sha256: sha(bytes) };
const context = { ...scope, repositoryId: id(9), sourceRevision: revision, stateSha256: 'b'.repeat(64) };
const expected = {
  ...scope,
  taskId: id(5),
  receiptId: id(6),
  operationId: id(7),
  sessionId: id(10),
  sourceRevision: revision,
  contractSha256: 'c'.repeat(64),
};
const checkpointId = id(11);
const decisionId = id(12);
const workspace = {
  schemaVersion: 1,
  ...scope,
  rootBindingId: id(13),
  sourceRevision: revision,
  observedAt: at,
};
const checkpoint = {
  schemaVersion: 1,
  workspaceId: scope.workspaceId,
  taskId: expected.taskId,
  sourceRevision: revision,
  recordedAt: at,
  status: 'completed_observed',
  evidence: [evidence],
};
const receipt = {
  schemaVersion: 1,
  ...scope,
  receiptId: expected.receiptId,
  operationId: expected.operationId,
  sessionId: expected.sessionId,
  sourceRevision: revision,
  contractSha256: expected.contractSha256,
  observedAt: at,
  outcome: 'observed_success',
  elapsedMs: 3,
  evidenceId: evidence.id,
  evidenceSha256: evidence.sha256,
};
const decision = {
  schemaVersion: 1,
  ...scope,
  decisionId,
  repositoryId: context.repositoryId,
  sourceRevision: revision,
  recordedAt: at,
  basis: 'observed',
  disposition: 'recorded',
  noteSha256: 'd'.repeat(64),
  evidence: [{ ...evidence, kind: 'test_receipt' }],
};

function input(c, d) {
  return {
    ...context,
    recordedAt: at,
    checkpoints: [{ taskId: expected.taskId, checkpointId, ...encodeCheckpoint(c) }],
    decisions: [{ decisionId, ...encodeDecision(d) }],
  };
}
const [mode, dir] = process.argv.slice(2);
assert.ok(['seed', 'verify', 'reject-corrupt'].includes(mode));
const file = join(dir, 'fixture.sqlite');
const db = new DatabaseSync(file);
try {
  const w = new WorkspaceMetadataStore(db, tenant);
  const c = new CheckpointArchive(db, scope);
  const r = new AuditReceiptStore(db, scope);
  const d = new ProjectDecisionStore(db, scope);
  if (mode === 'seed') {
    assert.equal(w.record(workspace), 'created');
    assert.equal(c.save(checkpointId, checkpoint), 'created');
    assert.equal(r.record(receipt), 'created');
    assert.equal(d.record(decision), 'created');
    const handoff = buildTaskbook(input(checkpoint, decision));
    writeFileSync(join(dir, 'handoff.json'), JSON.stringify(handoff), { flag: 'wx' });
    console.log(JSON.stringify({ pid: process.pid, phase: 'seed', sha256: handoff.sha256 }));
  } else if (mode === 'reject-corrupt') {
    assert.throws(() => c.read(expected.taskId, checkpointId, revision), /INTEGRITY/);
    console.log(JSON.stringify({ pid: process.pid, phase: mode }));
  } else {
    const recovered = c.read(expected.taskId, checkpointId, revision);
    const recoveredReceipt = r.get(expected.receiptId);
    const recoveredDecision = d.get(decisionId, context.repositoryId, revision);
    assert.deepEqual(w.get(scope.workspaceId), workspace);
    assert.deepEqual(w.listObservations(), [
      { workspaceId: scope.workspaceId, sourceRevision: revision, observedAt: at },
    ]);
    assert.deepEqual(recovered, checkpoint);
    assert.deepEqual(recoveredReceipt, receipt);
    assert.deepEqual(recoveredDecision, decision);
    const handoff = JSON.parse(readFileSync(join(dir, 'handoff.json'), 'utf8'));
    const reviewed = verifyTaskbookSources(
      handoff.json,
      handoff.sha256,
      context,
      input(recovered, recoveredDecision),
    );
    assert.equal(reviewed.freshness, 'matching_observation');
    assert.equal(reviewed.manualReviewRequired, true);
    const stale = verifyTaskbookSources(
      handoff.json,
      handoff.sha256,
      { ...context, stateSha256: 'e'.repeat(64) },
      input(recovered, recoveredDecision),
    );
    assert.equal(stale.freshness, 'stale');
    const observation = reviewOperationObservation({
      expected,
      checkpoint: encodeCheckpoint(recovered),
      receipt: encodeReceipt(recoveredReceipt),
      evidenceBytes: bytes,
    });
    assert.equal(observation.state, 'consistent_observation');
    assert.equal(observation.accepted, false);
    const otherTenant = { ...tenant, clientId: id(99) };
    const otherScope = { ...scope, clientId: id(99) };
    assert.deepEqual(new WorkspaceMetadataStore(db, otherTenant).listObservations(), []);
    assert.equal(
      new CheckpointArchive(db, otherScope).read(expected.taskId, checkpointId, revision),
      undefined,
    );
    assert.equal(new AuditReceiptStore(db, otherScope).get(expected.receiptId), undefined);
    assert.equal(
      new ProjectDecisionStore(db, otherScope).get(decisionId, context.repositoryId, revision),
      undefined,
    );
    assert.throws(
      () =>
        verifyTaskbookSources(
          handoff.json,
          handoff.sha256,
          { ...context, clientId: id(99) },
          input(recovered, recoveredDecision),
        ),
      /SCOPE/,
    );
    console.log(
      JSON.stringify({
        pid: process.pid,
        phase: 'verify',
        sha256: handoff.sha256,
        manualReviewRequired: true,
        accepted: false,
      }),
    );
  }
} finally {
  db.close();
}
