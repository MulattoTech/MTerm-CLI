// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  encodeWorkspace,
  verifyWorkspace,
  WorkspaceMetadataStore,
} from '../dist/continuity/workspace-record.js';

const id = (n) => '12345678-1234-4234-8234-' + String(n).padStart(12, '0');
const tenant = { ownerId: id(1), projectId: id(2), clientId: id(3) };
const scope = { ...tenant, workspaceId: id(4) };
const record = {
  schemaVersion: 1,
  ...scope,
  rootBindingId: id(5),
  sourceRevision: 'a'.repeat(40),
  observedAt: '2026-12-10T19:00:00.000Z',
};
const digest = (json) => createHash('sha256').update(json, 'utf8').digest('hex');

test('workspace metadata round trips with canonical bytes and exact scope', () => {
  const result = encodeWorkspace(record);
  assert.equal(result.sha256, digest(result.json));
  assert.deepEqual(verifyWorkspace(result.json, result.sha256, scope), record);
  assert.deepEqual(encodeWorkspace({ ...record }), result);
});

test('unexpected fields, paths, permissions and credentials are rejected without echoing them', () => {
  for (const extra of [
    { path: '/synthetic' },
    { permissions: ['read'] },
    { credential: 'synthetic-secret' },
    { command: 'synthetic-command' },
    { environment: {} },
  ]) {
    assert.throws(() => encodeWorkspace({ ...record, ...extra }), /INVALID_WORKSPACE_RECORD/);
  }
});

test('unknown schema, invalid IDs, revision and timestamps fail', () => {
  for (const patch of [
    { schemaVersion: 2 },
    { ownerId: 'owner' },
    { workspaceId: '../workspace' },
    { rootBindingId: '/synthetic/root' },
    { sourceRevision: 'main' },
    { observedAt: '2026-02-30T00:00:00.000Z' },
  ]) {
    assert.throws(() => encodeWorkspace({ ...record, ...patch }), /INVALID_WORKSPACE_RECORD/);
  }
});

test('verification rejects corrupt, noncanonical, oversized and mismatched records', () => {
  const { json, sha256 } = encodeWorkspace(record);
  assert.throws(() => verifyWorkspace(json, '0'.repeat(64), scope), /INTEGRITY/);
  const noncanonical = json + ' ';
  assert.throws(() => verifyWorkspace(noncanonical, digest(noncanonical), scope));
  const oversized = ' '.repeat(4097);
  assert.throws(() => verifyWorkspace(oversized, digest(oversized), scope));
  for (const key of ['ownerId', 'projectId', 'clientId', 'workspaceId']) {
    assert.throws(() => verifyWorkspace(json, sha256, { ...scope, [key]: id(9) }), /SCOPE/);
  }
});

test('accessor metadata is rejected without calling it', () => {
  let invoked = false;
  const value = { ...record };
  Object.defineProperty(value, 'ownerId', {
    enumerable: true,
    get() {
      invoked = true;
      return tenant.ownerId;
    },
  });
  assert.throws(() => encodeWorkspace(value), /INVALID_WORKSPACE_RECORD/);
  assert.equal(invoked, false);
});

test('SQLite store persists metadata across independently reopened fixture handles', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mterm-workspace-fixture-'));
  const file = join(dir, 'metadata.sqlite');
  try {
    const first = new DatabaseSync(file);
    try {
      const store = new WorkspaceMetadataStore(first, tenant);
      assert.equal(store.get(scope.workspaceId), undefined);
      assert.equal(store.record(record), 'created');
      assert.equal(store.record({ ...record }), 'existing');
    } finally {
      first.close();
    }
    const second = new DatabaseSync(file);
    try {
      const store = new WorkspaceMetadataStore(second, tenant);
      assert.deepEqual(store.get(scope.workspaceId), record);
    } finally {
      second.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('metadata stores are isolated by owner, project and client scope', () => {
  const db = new DatabaseSync(':memory:');
  try {
    const store = new WorkspaceMetadataStore(db, tenant);
    store.record(record);
    for (const key of ['ownerId', 'projectId', 'clientId']) {
      const other = new WorkspaceMetadataStore(db, { ...tenant, [key]: id(9) });
      assert.equal(other.get(scope.workspaceId), undefined);
      assert.throws(() => other.record(record), /SCOPE/);
    }
    assert.deepEqual(store.get(scope.workspaceId), record);
  } finally {
    db.close();
  }
});

test('different metadata for an existing identity is refused without replacement', () => {
  const db = new DatabaseSync(':memory:');
  try {
    const store = new WorkspaceMetadataStore(db, tenant);
    store.record(record);
    for (const patch of [
      { rootBindingId: id(10) },
      { sourceRevision: 'b'.repeat(40) },
      { observedAt: '2026-12-10T20:00:00.000Z' },
    ]) {
      assert.throws(() => store.record({ ...record, ...patch }), /CONFLICT/);
    }
    assert.deepEqual(store.get(scope.workspaceId), record);
  } finally {
    db.close();
  }
});

test('a corrupted stored record is not returned as valid metadata', () => {
  const db = new DatabaseSync(':memory:');
  try {
    const store = new WorkspaceMetadataStore(db, tenant);
    store.record(record);
    db.prepare('UPDATE mterm_workspace_records_v1 SET digest = ?').run('0'.repeat(64));
    assert.throws(() => store.get(scope.workspaceId), /INTEGRITY/);
    assert.throws(() => store.record(record), /INTEGRITY/);
  } finally {
    db.close();
  }
});

test('invalid records do not create rows', () => {
  const db = new DatabaseSync(':memory:');
  try {
    const store = new WorkspaceMetadataStore(db, tenant);
    assert.throws(() => store.record({ ...record, sourceRevision: 'main' }));
    assert.equal(store.get(scope.workspaceId), undefined);
  } finally {
    db.close();
  }
});
