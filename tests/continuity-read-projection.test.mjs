// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { WorkspaceMetadataStore } from '../dist/continuity/workspace-record.js';
import { AuditReceiptStore } from '../dist/continuity/audit-receipt.js';
import { CheckpointArchive } from '../dist/continuity/checkpoint-archive.js';
import { ProjectDecisionStore } from '../dist/continuity/project-decision.js';

const id = (n) => '12345678-1234-4234-8234-' + String(n).padStart(12, '0');
const tenant = { ownerId: id(1), projectId: id(2), clientId: id(3) };
const scope = { ...tenant, workspaceId: id(4) };
const rev = 'a'.repeat(40);
const at = '2026-12-10T19:00:00.000Z';

// A test-only adapter captures the result actually returned by SQLite, before
// the production decoder. It delegates writes and statement execution to SQLite.
function fixture(fn) {
  const db = new DatabaseSync(':memory:');
  const rows = [];
  const observed = {
    exec: db.exec.bind(db),
    prepare(sql) {
      const stmt = db.prepare(sql);
      if (!sql.trimStart().startsWith('SELECT ')) return stmt;
      return {
        get(...args) {
          const row = stmt.get(...args);
          if (row) rows.push(row);
          return row;
        },
        all(...args) {
          const result = stmt.all(...args);
          rows.push(...result);
          return result;
        },
      };
    },
  };
  try {
    fn(db, observed, rows);
  } finally {
    db.close();
  }
}

function assertRefused(read, rows, field) {
  rows.length = 0;
  assert.throws(read, /INVALID_|SCOPE_MISMATCH/);
  assert.ok(rows.length > 0);
  assert.ok(
    rows.some((row) => row[field] === null),
    'malformed stored field must not cross SQL projection',
  );
}

test('workspace point and list reads reject oversized stored JSON before returning it to the decoder', () =>
  fixture((db, observed, rows) => {
    const store = new WorkspaceMetadataStore(observed, tenant);
    const record = { schemaVersion: 1, ...scope, rootBindingId: id(5), sourceRevision: rev, observedAt: at };
    assert.equal(store.record(record), 'created');
    assert.deepEqual(store.get(scope.workspaceId), record);
    db.prepare('UPDATE mterm_workspace_records_v1 SET json = ?').run('é'.repeat(2049));
    assertRefused(() => store.get(scope.workspaceId), rows, 'json');
    assertRefused(() => store.listObservations(), rows, 'json');
  }));

test('workspace reads bound digest and listed identity fields', () =>
  fixture((db, observed, rows) => {
    const store = new WorkspaceMetadataStore(observed, tenant);
    store.record({ schemaVersion: 1, ...scope, rootBindingId: id(5), sourceRevision: rev, observedAt: at });
    db.prepare('UPDATE mterm_workspace_records_v1 SET digest = ?').run('é'.repeat(64));
    assertRefused(() => store.get(scope.workspaceId), rows, 'digest');
    assertRefused(() => store.listObservations(), rows, 'digest');
    db.prepare('UPDATE mterm_workspace_records_v1 SET digest = ?, workspace_id = ?').run(
      'a'.repeat(64),
      'x'.repeat(37),
    );
    assertRefused(() => store.listObservations(), rows, 'workspace_id');
  }));

test('audit receipt point reads bound byte-length rather than character count', () =>
  fixture((db, observed, rows) => {
    const store = new AuditReceiptStore(observed, scope);
    const record = {
      schemaVersion: 1,
      ...scope,
      receiptId: id(5),
      operationId: id(6),
      sessionId: id(7),
      sourceRevision: rev,
      contractSha256: 'b'.repeat(64),
      observedAt: at,
      outcome: 'observed_success',
      elapsedMs: 15,
      evidenceId: id(8),
      evidenceSha256: 'c'.repeat(64),
    };
    store.record(record);
    assert.deepEqual(store.get(record.receiptId), record);
    db.prepare('UPDATE mterm_audit_receipts_v1 SET json = ?').run('é'.repeat(2049));
    assertRefused(() => store.get(record.receiptId), rows, 'json');
  }));

test('audit receipt reads reject an oversized byte-length digest', () =>
  fixture((db, observed, rows) => {
    const store = new AuditReceiptStore(observed, scope);
    const record = {
      schemaVersion: 1,
      ...scope,
      receiptId: id(5),
      operationId: id(6),
      sessionId: id(7),
      sourceRevision: rev,
      contractSha256: 'b'.repeat(64),
      observedAt: at,
      outcome: 'observed_success',
      elapsedMs: 15,
      evidenceId: id(8),
      evidenceSha256: 'c'.repeat(64),
    };
    store.record(record);
    db.prepare('UPDATE mterm_audit_receipts_v1 SET digest = ?').run('é'.repeat(64));
    assertRefused(() => store.get(record.receiptId), rows, 'digest');
  }));

test('checkpoint point and list reads bound stored JSON and digest fields', () =>
  fixture((db, observed, rows) => {
    const store = new CheckpointArchive(observed, scope);
    const record = {
      schemaVersion: 1,
      workspaceId: scope.workspaceId,
      taskId: id(5),
      sourceRevision: rev,
      recordedAt: at,
      status: 'needs_reconciliation',
      evidence: [{ id: id(6), sha256: 'b'.repeat(64) }],
    };
    store.save(id(7), record);
    assert.deepEqual(store.read(record.taskId, id(7), rev), record);
    db.prepare('UPDATE mterm_checkpoint_archive_v1 SET json = ?').run('é'.repeat(8193));
    assertRefused(() => store.read(record.taskId, id(7), rev), rows, 'json');
    assertRefused(() => store.list(record.taskId), rows, 'json');
  }));

test('checkpoint list bounds revision and checkpoint identity fields', () =>
  fixture((db, observed, rows) => {
    const store = new CheckpointArchive(observed, scope);
    const record = {
      schemaVersion: 1,
      workspaceId: scope.workspaceId,
      taskId: id(5),
      sourceRevision: rev,
      recordedAt: at,
      status: 'needs_reconciliation',
      evidence: [{ id: id(6), sha256: 'b'.repeat(64) }],
    };
    store.save(id(7), record);
    db.prepare('UPDATE mterm_checkpoint_archive_v1 SET source_revision = ?').run('é'.repeat(40));
    assertRefused(() => store.read(record.taskId, id(7), rev), rows, 'source_revision');
    assertRefused(() => store.list(record.taskId), rows, 'source_revision');
    db.prepare('UPDATE mterm_checkpoint_archive_v1 SET source_revision = ?, checkpoint_id = ?').run(
      rev,
      'x'.repeat(37),
    );
    assertRefused(() => store.list(record.taskId), rows, 'checkpoint_id');
  }));

test('project decision reads bound JSON, digest and associated identity fields', () =>
  fixture((db, observed, rows) => {
    const store = new ProjectDecisionStore(observed, scope);
    const record = {
      schemaVersion: 1,
      ...scope,
      decisionId: id(5),
      repositoryId: id(6),
      sourceRevision: rev,
      recordedAt: at,
      basis: 'observed',
      disposition: 'recorded',
      noteSha256: 'b'.repeat(64),
      evidence: [{ id: id(7), kind: 'test_receipt', sha256: 'c'.repeat(64) }],
    };
    store.record(record);
    const read = () => store.get(record.decisionId, record.repositoryId, rev);
    assert.deepEqual(read(), record);
    db.prepare('UPDATE mterm_project_decisions_v1 SET json = ?').run('é'.repeat(4097));
    assertRefused(read, rows, 'json');
    db.prepare('UPDATE mterm_project_decisions_v1 SET digest = ?').run('é'.repeat(64));
    assertRefused(read, rows, 'digest');
    db.prepare('UPDATE mterm_project_decisions_v1 SET repository_id = ?, source_revision = ?').run(
      'x'.repeat(37),
      'x'.repeat(41),
    );
    assertRefused(read, rows, 'repository_id');
    assert.equal(rows.at(-1).source_revision, null);
  }));
