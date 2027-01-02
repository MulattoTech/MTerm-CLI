// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { WorkspaceMetadataStore } from '../dist/continuity/workspace-record.js';

const id = (n) => '12345678-1234-4234-8234-' + String(n).padStart(12, '0');
const tenant = { ownerId: id(1), projectId: id(2), clientId: id(3) };
const record = (n, t = tenant) => ({
  schemaVersion: 1,
  ...t,
  workspaceId: id(n),
  rootBindingId: id(5),
  sourceRevision: 'a'.repeat(40),
  observedAt: '2026-12-10T19:00:00.000Z',
});
const summary = (r) => ({
  workspaceId: r.workspaceId,
  sourceRevision: r.sourceRevision,
  observedAt: r.observedAt,
});
const fixture = (fn) => {
  const db = new DatabaseSync(':memory:');
  try {
    fn(db);
  } finally {
    db.close();
  }
};

test('workspace observation listing is deterministic, minimal and read-only', () =>
  fixture((db) => {
    const store = new WorkspaceMetadataStore(db, tenant);
    assert.deepEqual(store.listObservations(), []);
    store.record(record(20));
    store.record(record(10));
    assert.deepEqual(store.listObservations(), [summary(record(10)), summary(record(20))]);
    assert.deepEqual(store.get(id(10)), record(10));
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM mterm_workspace_records_v1').get().n, 2);
  }));

test('discovery remains restricted to the already supplied tenant scope', () =>
  fixture((db) => {
    const store = new WorkspaceMetadataStore(db, tenant);
    store.record(record(10));
    for (const key of Object.keys(tenant)) {
      const other = { ...tenant, [key]: id(99) };
      const s = new WorkspaceMetadataStore(db, other);
      assert.deepEqual(s.listObservations(), []);
      s.record(record(11, other));
      assert.deepEqual(s.listObservations(), [summary(record(11, other))]);
      assert.deepEqual(store.listObservations(), [summary(record(10))]);
    }
  }));

test('one corrupted record fails the whole listing rather than returning partial results', () =>
  fixture((db) => {
    const store = new WorkspaceMetadataStore(db, tenant);
    store.record(record(10));
    store.record(record(20));
    db.prepare('UPDATE mterm_workspace_records_v1 SET digest = ? WHERE workspace_id = ?').run(
      '0'.repeat(64),
      id(20),
    );
    assert.throws(() => store.listObservations(), /INTEGRITY/);
  }));

test('listing fails closed on row identity mismatch and oversized persisted fields', () =>
  fixture((db) => {
    const store = new WorkspaceMetadataStore(db, tenant);
    store.record(record(10));
    db.prepare('UPDATE mterm_workspace_records_v1 SET workspace_id = ?').run(id(20));
    assert.throws(() => store.listObservations(), /SCOPE/);
    db.prepare('UPDATE mterm_workspace_records_v1 SET json = ?').run(' '.repeat(4097));
    assert.throws(() => store.listObservations(), /INVALID_WORKSPACE_RECORD/);
  }));

test('discovery bounds existing records and refuses an over-capacity legacy table', () =>
  fixture((db) => {
    const store = new WorkspaceMetadataStore(db, tenant);
    for (let n = 100; n < 228; n++) store.record(record(n));
    assert.equal(store.listObservations().length, 128);
    const row = db.prepare('SELECT json,digest FROM mterm_workspace_records_v1 LIMIT 1').get();
    db.prepare(
      'INSERT INTO mterm_workspace_records_v1 (owner_id,project_id,client_id,workspace_id,json,digest) VALUES (?,?,?,?,?,?)',
    ).run(tenant.ownerId, tenant.projectId, tenant.clientId, id(228), row.json, row.digest);
    assert.throws(() => store.listObservations(), /LIMIT/);
  }));
