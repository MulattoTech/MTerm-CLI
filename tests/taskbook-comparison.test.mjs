// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { encodeCheckpoint } from '../dist/continuity/checkpoint-format.js';
import { encodeDecision } from '../dist/continuity/project-decision.js';
import { buildTaskbook, compareTaskbookSnapshots } from '../dist/continuity/taskbook.js';
const id = (n) => '12345678-1234-4234-8234-' + String(n).padStart(12, '0');
const scope = { ownerId: id(1), projectId: id(2), clientId: id(3), workspaceId: id(4), repositoryId: id(5) };
const revision = 'a'.repeat(40);
const a = '2026-12-10T19:00:00.000Z',
  b = '2026-12-10T19:01:00.000Z';
const ctx = { ...scope, sourceRevision: revision, stateSha256: 'b'.repeat(64) };
const sha = (x) => createHash('sha256').update(x).digest('hex');
const task = (n, recordId = n + 1000, patch = {}) => {
  const r = {
    schemaVersion: 1,
    workspaceId: scope.workspaceId,
    taskId: id(n),
    sourceRevision: revision,
    recordedAt: a,
    status: 'needs_reconciliation',
    evidence: [],
    ...patch,
  };
  return { taskId: id(n), checkpointId: id(recordId), ...encodeCheckpoint(r) };
};
const decision = (n, patch = {}) => {
  const r = {
    schemaVersion: 1,
    ownerId: scope.ownerId,
    projectId: scope.projectId,
    clientId: scope.clientId,
    workspaceId: scope.workspaceId,
    repositoryId: scope.repositoryId,
    decisionId: id(n),
    sourceRevision: revision,
    recordedAt: a,
    basis: 'hypothesis',
    disposition: 'unresolved',
    noteSha256: 'c'.repeat(64),
    evidence: [],
    ...patch,
  };
  return { decisionId: id(n), ...encodeDecision(r) };
};
const source = (patch = {}) => ({
  ...ctx,
  recordedAt: a,
  checkpoints: [task(10)],
  decisions: [decision(20)],
  ...patch,
});
const snapshot = (s) => ({ ...buildTaskbook(s), source: s });
const compare = (before = source(), after = source({ recordedAt: b }), current = ctx) =>
  compareTaskbookSnapshots(snapshot(before), snapshot(after), current);

test('identical referenced records remain unchanged across observations', () => {
  const r = compare();
  assert.deepEqual(r.tasks, [{ id: id(10), change: 'unchanged' }]);
  assert.deepEqual(r.decisions, [{ id: id(20), change: 'unchanged' }]);
  assert.equal(r.coverage, 'partial_observations_only');
  assert.equal(r.manualReviewRequired, true);
  assert.equal(r.sourceRevisionChanged, false);
});
test('only-before and only-after records do not imply removal or creation', () => {
  const r = compare(
    source({ checkpoints: [task(11), task(10)], decisions: [decision(20)] }),
    source({ recordedAt: b, checkpoints: [task(12), task(10)], decisions: [decision(21)] }),
  );
  assert.deepEqual(r.tasks, [
    { id: id(10), change: 'unchanged' },
    { id: id(11), change: 'only_before' },
    { id: id(12), change: 'only_after' },
  ]);
  assert.deepEqual(r.decisions, [
    { id: id(20), change: 'only_before' },
    { id: id(21), change: 'only_after' },
  ]);
});
test('a different checkpoint reference is a change rather than proven progress', () => {
  const r = compare(
    source(),
    source({ recordedAt: b, checkpoints: [task(10, 2222, { recordedAt: b, status: 'failed_observed' })] }),
  );
  assert.deepEqual(r.tasks, [{ id: id(10), change: 'changed_reference' }]);
  assert.equal(r.manualReviewRequired, true);
});
test('different bytes under immutable IDs are conflicts', () => {
  const r = compare(
    source(),
    source({
      recordedAt: b,
      checkpoints: [task(10, 1010, { status: 'failed_observed' })],
      decisions: [decision(20, { noteSha256: 'e'.repeat(64) })],
    }),
  );
  assert.deepEqual(r.tasks, [{ id: id(10), change: 'conflicting_reference' }]);
  assert.deepEqual(r.decisions, [{ id: id(20), change: 'conflicting_reference' }]);
});
test('stale context and source revision changes remain explicit', () => {
  const later = source({
    recordedAt: b,
    sourceRevision: 'd'.repeat(40),
    stateSha256: 'e'.repeat(64),
    checkpoints: [task(10, 2222, { sourceRevision: 'd'.repeat(40), recordedAt: b })],
    decisions: [],
  });
  const r = compare(source(), later, {
    ...ctx,
    sourceRevision: later.sourceRevision,
    stateSha256: later.stateSha256,
  });
  assert.equal(r.sourceRevisionChanged, true);
  assert.equal(r.stateDigestChanged, true);
  assert.equal(r.beforeFreshness, 'stale');
  assert.equal(r.afterFreshness, 'matching_observation');
  assert.equal(r.manualReviewRequired, true);
});
test('cross-scope and mismatched source reconstruction fail closed', () => {
  const x = snapshot(source());
  const y = snapshot(source({ recordedAt: b }));
  for (const k of Object.keys(scope))
    assert.throws(() => compareTaskbookSnapshots(x, y, { ...ctx, [k]: id(99) }), /SCOPE/);
  const changed = JSON.parse(y.json);
  changed.tasks[0].observedStatus = 'failed_observed';
  const json = JSON.stringify(changed);
  assert.throws(
    () => compareTaskbookSnapshots(x, { ...y, json, sha256: sha(json) }, ctx),
    /REFERENCE_MISMATCH/,
  );
});
test('backward timestamps and differing snapshots at an identical timestamp are ambiguous', () => {
  assert.throws(() => compare(source({ recordedAt: b }), source()), /ORDER/);
  assert.throws(() => compare(source(), source({ checkpoints: [task(11)] })), /ORDER/);
  assert.deepEqual(compare(source(), source()).tasks, [{ id: id(10), change: 'unchanged' }]);
});
test('bounded sources, strict wrappers and digest mismatch fail closed', () => {
  const x = snapshot(source()),
    y = snapshot(source({ recordedAt: b }));
  assert.throws(() => compareTaskbookSnapshots({ ...x, command: 'synthetic' }, y, ctx), /INVALID_TASKBOOK/);
  assert.throws(() => compareTaskbookSnapshots(x, { ...y, sha256: '0'.repeat(64) }, ctx), /INTEGRITY/);
  assert.throws(
    () =>
      compareTaskbookSnapshots(
        { ...x, source: source({ checkpoints: Array.from({ length: 33 }, (_, i) => task(i + 100)) }) },
        y,
        ctx,
      ),
    /INVALID_TASKBOOK/,
  );
});

test('checkpoint identity conflicts remain explicit across different task observations', () => {
  const r = compare(
    source({ checkpoints: [task(10, 1010), task(30, 1030)] }),
    source({ recordedAt: b, checkpoints: [task(11, 1010), task(30, 1030)] }),
  );
  assert.deepEqual(r.tasks, [
    { id: id(10), change: 'conflicting_reference' },
    { id: id(11), change: 'conflicting_reference' },
    { id: id(30), change: 'unchanged' },
  ]);
  assert.equal(r.coverage, 'partial_observations_only');
  assert.equal(r.manualReviewRequired, true);
});

test('checkpoint identity conflicts take precedence over ordinary per-task changes', () => {
  const r = compare(
    source({ checkpoints: [task(10, 1010), task(11, 1011), task(30, 1030)] }),
    source({
      recordedAt: b,
      checkpoints: [task(10, 2010), task(11, 1010), task(30, 1030)],
    }),
  );
  assert.deepEqual(r.tasks, [
    { id: id(10), change: 'conflicting_reference' },
    { id: id(11), change: 'conflicting_reference' },
    { id: id(30), change: 'unchanged' },
  ]);
});

test('multiple cross-task checkpoint conflicts are deterministic and identify each affected task', () => {
  const before = source({ checkpoints: [task(11, 1011), task(10, 1010), task(30, 1030)] });
  const after = source({
    recordedAt: b,
    checkpoints: [task(30, 1030), task(11, 1010), task(10, 1011)],
  });
  const r = compare(before, after);
  assert.deepEqual(r.tasks, [
    { id: id(10), change: 'conflicting_reference' },
    { id: id(11), change: 'conflicting_reference' },
    { id: id(30), change: 'unchanged' },
  ]);
  assert.deepEqual(
    compare(
      { ...before, checkpoints: [...before.checkpoints].reverse() },
      { ...after, checkpoints: [...after.checkpoints].reverse() },
    ).tasks,
    r.tasks,
  );
});

test('independent reference changes and partial observation differences retain their existing labels', () => {
  const r = compare(
    source({ checkpoints: [task(10, 1010), task(11, 1011), task(30, 1030)] }),
    source({
      recordedAt: b,
      checkpoints: [task(10, 2010), task(12, 1012), task(30, 1030)],
    }),
  );
  assert.deepEqual(r.tasks, [
    { id: id(10), change: 'changed_reference' },
    { id: id(11), change: 'only_before' },
    { id: id(12), change: 'only_after' },
    { id: id(30), change: 'unchanged' },
  ]);
  assert.deepEqual(r.decisions, [{ id: id(20), change: 'unchanged' }]);
  assert.equal(r.manualReviewRequired, true);
});

test('matching snapshots retain explicit empty staleness reasons', () => {
  const r = compare();
  assert.equal(r.beforeFreshness, 'matching_observation');
  assert.equal(r.afterFreshness, 'matching_observation');
  assert.deepEqual(r.beforeStaleReasons, []);
  assert.deepEqual(r.afterStaleReasons, []);
});

test('unchanged historical snapshots retain each mismatch against the supplied current context', () => {
  for (const [patch, reasons] of [
    [{ sourceRevision: 'd'.repeat(40) }, ['source_revision_changed']],
    [{ stateSha256: 'e'.repeat(64) }, ['state_digest_changed']],
    [
      { sourceRevision: 'd'.repeat(40), stateSha256: 'e'.repeat(64) },
      ['source_revision_changed', 'state_digest_changed'],
    ],
  ]) {
    const r = compare(source(), source({ recordedAt: b }), { ...ctx, ...patch });
    assert.equal(r.beforeFreshness, 'stale');
    assert.equal(r.afterFreshness, 'stale');
    assert.equal(r.sourceRevisionChanged, false);
    assert.equal(r.stateDigestChanged, false);
    assert.deepEqual(r.beforeStaleReasons, reasons);
    assert.deepEqual(r.afterStaleReasons, reasons);
    assert.equal(r.manualReviewRequired, true);
  }
});

test('each snapshot reports its own mismatch reasons independently of between-snapshot changes', () => {
  const later = source({
    recordedAt: b,
    sourceRevision: 'd'.repeat(40),
    stateSha256: 'e'.repeat(64),
    checkpoints: [],
    decisions: [],
  });
  const r = compare(source(), later, { ...ctx, sourceRevision: later.sourceRevision });
  assert.equal(r.beforeFreshness, 'stale');
  assert.equal(r.afterFreshness, 'stale');
  assert.deepEqual(r.beforeStaleReasons, ['source_revision_changed']);
  assert.deepEqual(r.afterStaleReasons, ['state_digest_changed']);
  assert.equal(r.sourceRevisionChanged, true);
  assert.equal(r.stateDigestChanged, true);
  const matchingAfter = compare(source(), later, {
    ...ctx,
    sourceRevision: later.sourceRevision,
    stateSha256: later.stateSha256,
  });
  assert.deepEqual(matchingAfter.beforeStaleReasons, ['source_revision_changed', 'state_digest_changed']);
  assert.deepEqual(matchingAfter.afterStaleReasons, []);
  assert.equal(matchingAfter.afterFreshness, 'matching_observation');
});

test('freshness reason reporting does not suppress reference conflicts or manual review', () => {
  const r = compare(
    source({ checkpoints: [task(10, 1010)] }),
    source({ recordedAt: b, checkpoints: [task(11, 1010)] }),
    { ...ctx, stateSha256: 'e'.repeat(64) },
  );
  assert.deepEqual(r.beforeStaleReasons, ['state_digest_changed']);
  assert.deepEqual(r.afterStaleReasons, ['state_digest_changed']);
  assert.deepEqual(r.tasks, [
    { id: id(10), change: 'conflicting_reference' },
    { id: id(11), change: 'conflicting_reference' },
  ]);
  assert.equal(r.coverage, 'partial_observations_only');
  assert.equal(r.manualReviewRequired, true);
});
