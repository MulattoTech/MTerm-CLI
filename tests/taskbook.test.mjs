// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { encodeCheckpoint } from '../dist/continuity/checkpoint-format.js';
import { encodeDecision } from '../dist/continuity/project-decision.js';
import { buildTaskbook, reviewTaskbook, verifyTaskbookSources } from '../dist/continuity/taskbook.js';

const id = (n) => '12345678-1234-4234-8234-' + String(n).padStart(12, '0');
const scope = { ownerId: id(1), projectId: id(2), clientId: id(3), workspaceId: id(4) };
const context = {
  ...scope,
  repositoryId: id(5),
  sourceRevision: 'a'.repeat(40),
  stateSha256: 'b'.repeat(64),
};
const at = '2026-12-10T19:00:00.000Z';
const sha = (s) => createHash('sha256').update(s).digest('hex');
const checkpoint = (n = 10, patch = {}) => {
  const value = {
    schemaVersion: 1,
    workspaceId: scope.workspaceId,
    taskId: id(n),
    sourceRevision: context.sourceRevision,
    recordedAt: at,
    status: 'needs_reconciliation',
    evidence: [],
    ...patch,
  };
  return { taskId: value.taskId, checkpointId: id(n + 1000), ...encodeCheckpoint(value) };
};
const decision = (n = 20, patch = {}) => {
  const value = {
    schemaVersion: 1,
    ...scope,
    decisionId: id(n),
    repositoryId: context.repositoryId,
    sourceRevision: context.sourceRevision,
    recordedAt: at,
    basis: 'hypothesis',
    disposition: 'unresolved',
    noteSha256: 'c'.repeat(64),
    evidence: [],
    ...patch,
  };
  return { decisionId: value.decisionId, ...encodeDecision(value) };
};
const input = (patch = {}) => ({
  ...context,
  recordedAt: at,
  checkpoints: [checkpoint()],
  decisions: [decision()],
  ...patch,
});

test('builds compact manually reviewed handoff from exact supplied metadata', () => {
  const out = buildTaskbook(input());
  assert.equal(out.sha256, sha(out.json));
  const r = reviewTaskbook(out.json, out.sha256, context);
  assert.equal(r.freshness, 'matching_observation');
  assert.deepEqual(r.staleReasons, []);
  assert.equal(r.manualReviewRequired, true);
  assert.equal(r.taskbook.tasks[0].taskId, id(10));
  assert.equal(r.taskbook.tasks[0].observedStatus, 'needs_reconciliation');
  assert.equal(r.taskbook.decisions[0].basis, 'hypothesis');
  assert.equal(r.taskbook.decisions[0].disposition, 'unresolved');
  assert.equal(r.taskbook.tasks[0].checkpointSha256, checkpoint().sha256);
  assert.equal(r.taskbook.decisions[0].decisionSha256, decision().sha256);
  assert.equal(out.json.includes('noteSha256'), false);
  assert.equal(out.json.includes('evidence'), false);
});

test('canonical result is deterministic and independent of supplied item order', () => {
  const a = buildTaskbook(
    input({ checkpoints: [checkpoint(12), checkpoint(10)], decisions: [decision(22), decision(20)] }),
  );
  const b = buildTaskbook(
    input({ checkpoints: [checkpoint(10), checkpoint(12)], decisions: [decision(20), decision(22)] }),
  );
  assert.deepEqual(a, b);
});

test('different current revisions and state digests flag stale context without granting authority', () => {
  const e = buildTaskbook(input());
  const r = reviewTaskbook(e.json, e.sha256, {
    ...context,
    sourceRevision: 'd'.repeat(40),
    stateSha256: 'e'.repeat(64),
  });
  assert.equal(r.freshness, 'stale');
  assert.deepEqual(r.staleReasons, ['source_revision_changed', 'state_digest_changed']);
  assert.equal(r.manualReviewRequired, true);
  assert.deepEqual(
    reviewTaskbook(e.json, e.sha256, { ...context, stateSha256: 'e'.repeat(64) }).staleReasons,
    ['state_digest_changed'],
  );
});

test('different owner, project, client, workspace or repository is rejected rather than returned as stale', () => {
  const e = buildTaskbook(input());
  for (const key of ['ownerId', 'projectId', 'clientId', 'workspaceId', 'repositoryId']) {
    assert.throws(() => reviewTaskbook(e.json, e.sha256, { ...context, [key]: id(999) }), /SCOPE/);
  }
});

test('rejects digest corruption, noncanonical data and duplicate JSON keys', () => {
  const e = buildTaskbook(input());
  assert.throws(() => reviewTaskbook(e.json, '0'.repeat(64), context), /INTEGRITY/);
  const padded = e.json + ' ';
  assert.throws(() => reviewTaskbook(padded, sha(padded), context));
  const dup = e.json.replace('"schemaVersion":1', '"schemaVersion":1,"schemaVersion":1');
  assert.throws(() => reviewTaskbook(dup, sha(dup), context));
  const huge = ' '.repeat(32769);
  assert.throws(() => reviewTaskbook(huge, sha(huge), context));
});

test('rejects cross-scope and wrong-revision source metadata', () => {
  assert.throws(
    () => buildTaskbook(input({ checkpoints: [checkpoint(10, { workspaceId: id(99) })] })),
    /SCOPE/,
  );
  assert.throws(
    () => buildTaskbook(input({ checkpoints: [checkpoint(10, { sourceRevision: 'c'.repeat(40) })] })),
    /SCOPE/,
  );
  assert.throws(() => buildTaskbook(input({ decisions: [decision(20, { ownerId: id(99) })] })), /SCOPE/);
  assert.throws(() => buildTaskbook(input({ decisions: [decision(20, { repositoryId: id(99) })] })), /SCOPE/);
  assert.throws(
    () => buildTaskbook(input({ decisions: [decision(20, { sourceRevision: 'c'.repeat(40) })] })),
    /SCOPE/,
  );
});

test('rejects tampered evidence pins and mismatched task or decision references', () => {
  assert.throws(
    () => buildTaskbook(input({ checkpoints: [{ ...checkpoint(), sha256: '0'.repeat(64) }] })),
    /INTEGRITY/,
  );
  assert.throws(() => buildTaskbook(input({ checkpoints: [{ ...checkpoint(), taskId: id(99) }] })), /SCOPE/);
  assert.throws(() => buildTaskbook(input({ decisions: [{ ...decision(), decisionId: id(99) }] })), /SCOPE/);
});

test('no raw conversation, command, path, credential or permission fields are accepted', () => {
  for (const extra of [
    { conversation: 'synthetic' },
    { command: 'synthetic' },
    { permissions: ['read'] },
    { path: '/synthetic' },
    { token: 'synthetic' },
  ]) {
    assert.throws(() => buildTaskbook(input(extra)), /INVALID_TASKBOOK/);
  }
  const out = buildTaskbook(input());
  const obj = JSON.parse(out.json);
  obj.tasks[0].command = 'synthetic';
  const json = JSON.stringify(obj);
  assert.throws(() => reviewTaskbook(json, sha(json), context), /INVALID_TASKBOOK/);
});

test('rejects duplicate task, checkpoint or decision identity and oversized lists', () => {
  assert.throws(
    () => buildTaskbook(input({ checkpoints: [checkpoint(), checkpoint()] })),
    /INVALID_TASKBOOK/,
  );
  assert.throws(
    () =>
      buildTaskbook(
        input({
          checkpoints: [checkpoint(10), { ...checkpoint(11), checkpointId: checkpoint(10).checkpointId }],
        }),
      ),
    /INVALID_TASKBOOK/,
  );
  assert.throws(() => buildTaskbook(input({ decisions: [decision(), decision()] })), /INVALID_TASKBOOK/);
  assert.throws(
    () => buildTaskbook(input({ checkpoints: Array.from({ length: 33 }, (_, i) => checkpoint(i + 100)) })),
    /INVALID_TASKBOOK/,
  );
  assert.throws(
    () => buildTaskbook(input({ decisions: Array.from({ length: 33 }, (_, i) => decision(i + 100)) })),
    /INVALID_TASKBOOK/,
  );
});

test('sparse arrays and accessors are rejected without invoking getters', () => {
  let called = false;
  const value = input();
  Object.defineProperty(value, 'checkpoints', {
    enumerable: true,
    get() {
      called = true;
      return [];
    },
  });
  assert.throws(() => buildTaskbook(value), /INVALID_TASKBOOK/);
  const entries = new Array(1);
  Object.defineProperty(entries, '0', {
    enumerable: true,
    get() {
      called = true;
      return checkpoint();
    },
  });
  assert.throws(() => buildTaskbook(input({ checkpoints: entries })), /INVALID_TASKBOOK/);
  assert.throws(() => buildTaskbook(input({ decisions: new Array(1) })), /INVALID_TASKBOOK/);
  assert.equal(called, false);
});

test('rejects unknown version, status, timestamp and invented basis in a rehashed handoff', () => {
  const e = buildTaskbook(input());
  for (const patch of [
    (o) => {
      o.schemaVersion = 2;
    },
    (o) => {
      o.recordedAt = '2026-02-30T00:00:00.000Z';
    },
    (o) => {
      o.tasks[0].observedStatus = 'execute';
    },
    (o) => {
      o.decisions[0].basis = 'trusted';
    },
    (o) => {
      o.tasks[0].checkpointSha256 = 'bad';
    },
  ]) {
    const obj = JSON.parse(e.json);
    patch(obj);
    const json = JSON.stringify(obj);
    assert.throws(() => reviewTaskbook(json, sha(json), context), /INVALID_TASKBOOK/);
  }
});

test('refuses oversized source inputs and accepts explicit empty handoff without implying task completion', () => {
  assert.throws(() => buildTaskbook(input({ checkpoints: [{ ...checkpoint(), json: ' '.repeat(16385) }] })));
  assert.throws(() => buildTaskbook(input({ decisions: [{ ...decision(), json: ' '.repeat(8193) }] })));
  const e = buildTaskbook(input({ checkpoints: [], decisions: [] }));
  const r = reviewTaskbook(e.json, e.sha256, context);
  assert.deepEqual(r.taskbook.tasks, []);
  assert.deepEqual(r.taskbook.decisions, []);
  assert.equal(r.manualReviewRequired, true);
});

test('a rehashed modified summary must still match independently supplied source metadata', () => {
  const original = buildTaskbook(input());
  assert.equal(
    verifyTaskbookSources(original.json, original.sha256, context, input()).manualReviewRequired,
    true,
  );
  const changed = JSON.parse(original.json);
  changed.tasks[0].observedStatus = 'failed_observed';
  const json = JSON.stringify(changed);
  assert.equal(reviewTaskbook(json, sha(json), context).freshness, 'matching_observation');
  assert.throws(() => verifyTaskbookSources(json, sha(json), context, input()), /REFERENCE_MISMATCH/);
});

test('source verification refuses omitted or different source metadata and still flags stale current context', () => {
  const e = buildTaskbook(input());
  assert.throws(
    () => verifyTaskbookSources(e.json, e.sha256, context, input({ decisions: [] })),
    /REFERENCE_MISMATCH/,
  );
  assert.throws(
    () => verifyTaskbookSources(e.json, e.sha256, context, input({ checkpoints: [checkpoint(11)] })),
    /REFERENCE_MISMATCH/,
  );
  const stale = verifyTaskbookSources(e.json, e.sha256, { ...context, stateSha256: 'e'.repeat(64) }, input());
  assert.equal(stale.freshness, 'stale');
  assert.deepEqual(stale.staleReasons, ['state_digest_changed']);
  assert.equal(stale.manualReviewRequired, true);
});

test('observations newer than the taskbook timestamp are rejected', () => {
  assert.throws(
    () => buildTaskbook(input({ checkpoints: [checkpoint(10, { recordedAt: '2026-12-10T19:01:00.000Z' })] })),
    /INVALID_TASKBOOK/,
  );
  assert.throws(
    () => buildTaskbook(input({ decisions: [decision(20, { recordedAt: '2026-12-10T19:01:00.000Z' })] })),
    /INVALID_TASKBOOK/,
  );
});
