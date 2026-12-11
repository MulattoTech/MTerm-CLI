// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { CheckpointArchive } from '../dist/continuity/checkpoint-archive.js';

const id = (n) => '12345678-1234-4234-8234-' + String(n).padStart(12, '0');
const scope = { ownerId: id(1), projectId: id(2), clientId: id(3), workspaceId: id(4) };
const taskId = id(5);
const rev = 'a'.repeat(40);
const record = {
  schemaVersion: 1,
  workspaceId: scope.workspaceId,
  taskId,
  sourceRevision: rev,
  recordedAt: '2026-12-10T19:00:00.000Z',
  status: 'needs_reconciliation',
  evidence: [{ id: id(6), sha256: 'b'.repeat(64) }],
};
const fixture = (fn) => {
  const db = new DatabaseSync(':memory:');
  try {
    fn(new CheckpointArchive(db, scope), db);
  } finally {
    db.close();
  }
};

test('empty archive and exact immutable metadata read', () =>
  fixture((store) => {
    assert.deepEqual(store.list(taskId), []);
    assert.equal(store.read(taskId, id(7), rev), undefined);
    assert.equal(store.save(id(7), record), 'created');
    assert.deepEqual(store.read(taskId, id(7), rev), record);
    const items = store.list(taskId);
    assert.equal(items.length, 1);
    assert.equal(items[0].checkpointId, id(7));
    assert.equal(items[0].ordinal, 1);
    assert.equal(items[0].sourceRevision, rev);
    assert.equal(items[0].status, 'needs_reconciliation');
  }));

test('identical saves do not duplicate history and conflicting content fails', () =>
  fixture((store) => {
    assert.equal(store.save(id(7), record), 'created');
    assert.equal(store.save(id(7), { ...record }), 'existing');
    assert.throws(() => store.save(id(7), { ...record, status: 'failed_observed' }), /CONFLICT/);
    assert.deepEqual(store.read(taskId, id(7), rev), record);
    assert.equal(store.list(taskId).length, 1);
  }));

test('history retains insertion order and separate observed source revisions', () =>
  fixture((store) => {
    store.save(id(7), record);
    const later = { ...record, sourceRevision: 'c'.repeat(40), recordedAt: '2026-12-10T20:00:00.000Z' };
    store.save(id(8), later);
    assert.deepEqual(
      store.list(taskId).map((x) => [x.ordinal, x.checkpointId, x.sourceRevision]),
      [
        [1, id(7), rev],
        [2, id(8), later.sourceRevision],
      ],
    );
    assert.throws(() => store.read(taskId, id(7), later.sourceRevision), /SCOPE_MISMATCH/);
    assert.deepEqual(store.read(taskId, id(8), later.sourceRevision), later);
  }));

test('separates owner, project, client, workspace and task in supplied metadata scope', () =>
  fixture((store, db) => {
    store.save(id(7), record);
    for (const key of Object.keys(scope)) {
      const other = new CheckpointArchive(db, { ...scope, [key]: id(99) });
      assert.equal(other.read(taskId, id(7), rev), undefined);
      assert.deepEqual(other.list(taskId), []);
    }
    assert.equal(store.read(id(99), id(7), rev), undefined);
    assert.throws(() => store.save(id(9), { ...record, workspaceId: id(99) }), /SCOPE/);
  }));

test('archive rejects invalid metadata or IDs without inserting rows', () =>
  fixture((store) => {
    assert.throws(() => store.save('../x', record));
    assert.throws(() => store.save(id(7), { ...record, permissions: ['read'] }));
    assert.throws(() => store.save(id(7), { ...record, sourceRevision: 'main' }));
    assert.throws(() => store.read(taskId, id(7), 'main'));
    assert.deepEqual(store.list(taskId), []);
  }));

test('tampered digest fails read, list and duplicate save', () =>
  fixture((store, db) => {
    store.save(id(7), record);
    db.prepare('UPDATE mterm_checkpoint_archive_v1 SET digest = ?').run('0'.repeat(64));
    assert.throws(() => store.read(taskId, id(7), rev), /INTEGRITY/);
    assert.throws(() => store.list(taskId), /INTEGRITY/);
    assert.throws(() => store.save(id(7), record), /INTEGRITY/);
  }));

test('bounded history refuses the next distinct record without deleting prior metadata', () =>
  fixture((store) => {
    for (let n = 100; n < 164; n++) assert.equal(store.save(id(n), record), 'created');
    assert.equal(store.list(taskId).length, 64);
    assert.equal(store.save(id(100), record), 'existing');
    assert.throws(() => store.save(id(164), record), /LIMIT/);
    assert.deepEqual(store.read(taskId, id(100), rev), record);
    assert.equal(store.list(taskId).length, 64);
    assert.equal(store.save(id(164), { ...record, taskId: id(9) }), 'created');
  }));

test('checkpoint history survives database handle reopening', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mterm-checkpoint-fixture-'));
  try {
    const file = join(dir, 'checkpoint.sqlite');
    const first = new DatabaseSync(file);
    try {
      new CheckpointArchive(first, scope).save(id(7), record);
    } finally {
      first.close();
    }
    const second = new DatabaseSync(file);
    try {
      const store = new CheckpointArchive(second, scope);
      assert.deepEqual(store.read(taskId, id(7), rev), record);
      assert.equal(store.list(taskId)[0].ordinal, 1);
    } finally {
      second.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
