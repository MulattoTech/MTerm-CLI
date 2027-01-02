// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { Worker } from 'node:worker_threads';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WorkspaceMetadataStore } from '../dist/continuity/workspace-record.js';
import { AuditReceiptStore } from '../dist/continuity/audit-receipt.js';
import { CheckpointArchive } from '../dist/continuity/checkpoint-archive.js';

const id = (n) => '12345678-1234-4234-8234-' + String(n).padStart(12, '0');
const tenant = { ownerId: id(1), projectId: id(2), clientId: id(3) };
const scope = { ...tenant, workspaceId: id(4) };
const revision = 'a'.repeat(40);
const at = '2026-12-10T19:00:00.000Z';
const workspace = (t, n) => ({
  schemaVersion: 1,
  ...t,
  workspaceId: id(n),
  rootBindingId: id(5),
  sourceRevision: revision,
  observedAt: at,
});
const receipt = (s, n) => ({
  schemaVersion: 1,
  ...s,
  receiptId: id(n),
  operationId: id(6),
  sessionId: id(7),
  sourceRevision: revision,
  contractSha256: 'b'.repeat(64),
  observedAt: at,
  outcome: 'unknown',
  elapsedMs: null,
  evidenceId: null,
  evidenceSha256: null,
});
const checkpoint = (s, n) => ({
  schemaVersion: 1,
  workspaceId: s.workspaceId,
  taskId: id(n),
  sourceRevision: revision,
  recordedAt: at,
  status: 'needs_reconciliation',
  evidence: [],
});
const fixture = (fn) => {
  const db = new DatabaseSync(':memory:');
  try {
    fn(db);
  } finally {
    db.close();
  }
};
const count = (db, table) => {
  // Only fixed, test-owned table names are used below.
  return db.prepare('SELECT COUNT(*) AS n FROM ' + table).get().n;
};

test('workspace metadata refuses new rows at the 128-record tenant limit', () =>
  fixture((db) => {
    const store = new WorkspaceMetadataStore(db, tenant);
    for (let n = 100; n < 228; n++) assert.equal(store.record(workspace(tenant, n)), 'created');
    assert.throws(() => store.record(workspace(tenant, 228)), /LIMIT/);
    assert.equal(store.record(workspace(tenant, 100)), 'existing');
    assert.throws(
      () => store.record({ ...workspace(tenant, 100), sourceRevision: 'c'.repeat(40) }),
      /CONFLICT/,
    );
    assert.equal(count(db, 'mterm_workspace_records_v1'), 128);
    assert.deepEqual(store.get(id(100)), workspace(tenant, 100));
    const other = { ...tenant, clientId: id(999) };
    assert.equal(new WorkspaceMetadataStore(db, other).record(workspace(other, 100)), 'created');
  }));

test('workspace table refuses a distinct record at 4096 entries across tenants', () =>
  fixture((db) => {
    for (let t = 0; t < 32; t++) {
      const s = { ...tenant, clientId: id(10000 + t) };
      const store = new WorkspaceMetadataStore(db, s);
      for (let n = 100; n < 228; n++) store.record(workspace(s, n));
    }
    assert.equal(count(db, 'mterm_workspace_records_v1'), 4096);
    assert.throws(() => new WorkspaceMetadataStore(db, tenant).record(workspace(tenant, 100)), /LIMIT/);
    const first = { ...tenant, clientId: id(10000) };
    const existing = new WorkspaceMetadataStore(db, first);
    assert.equal(existing.record(workspace(first, 100)), 'existing');
    assert.deepEqual(existing.get(id(100)), workspace(first, 100));
  }));

test('audit receipt workspace limit is 256 and does not evict observations', () =>
  fixture((db) => {
    const store = new AuditReceiptStore(db, scope);
    for (let n = 100; n < 356; n++) assert.equal(store.record(receipt(scope, n)), 'created');
    assert.throws(() => store.record(receipt(scope, 356)), /LIMIT/);
    assert.equal(store.record(receipt(scope, 100)), 'existing');
    assert.throws(() => store.record({ ...receipt(scope, 100), elapsedMs: 1 }), /CONFLICT/);
    assert.equal(count(db, 'mterm_audit_receipts_v1'), 256);
    assert.deepEqual(store.get(id(100)), receipt(scope, 100));
    const other = { ...scope, workspaceId: id(999) };
    assert.equal(new AuditReceiptStore(db, other).record(receipt(other, 100)), 'created');
  }));

test('audit receipt table refuses a distinct record at 4096 entries', () =>
  fixture((db) => {
    for (let w = 0; w < 16; w++) {
      const s = { ...scope, workspaceId: id(10000 + w) };
      const store = new AuditReceiptStore(db, s);
      for (let n = 100; n < 356; n++) store.record(receipt(s, n));
    }
    assert.equal(count(db, 'mterm_audit_receipts_v1'), 4096);
    assert.throws(() => new AuditReceiptStore(db, scope).record(receipt(scope, 100)), /LIMIT/);
    const first = { ...scope, workspaceId: id(10000) };
    const existing = new AuditReceiptStore(db, first);
    assert.equal(existing.record(receipt(first, 100)), 'existing');
    assert.deepEqual(existing.get(id(100)), receipt(first, 100));
  }));

function fillCheckpoints(store, s) {
  for (let t = 10; t < 14; t++) {
    for (let n = 100; n < 164; n++) assert.equal(store.save(id(n), checkpoint(s, t)), 'created');
  }
}

test('checkpoint archive enforces 256 records per workspace across distinct tasks', () =>
  fixture((db) => {
    const store = new CheckpointArchive(db, scope);
    fillCheckpoints(store, scope);
    assert.throws(() => store.save(id(100), checkpoint(scope, 14)), /LIMIT/);
    assert.equal(store.save(id(100), checkpoint(scope, 10)), 'existing');
    assert.throws(
      () => store.save(id(100), { ...checkpoint(scope, 10), status: 'failed_observed' }),
      /CONFLICT/,
    );
    assert.equal(count(db, 'mterm_checkpoint_archive_v1'), 256);
    assert.deepEqual(store.read(id(10), id(100), revision), checkpoint(scope, 10));
    assert.equal(store.list(id(10)).length, 64);
    const other = { ...scope, workspaceId: id(999) };
    assert.equal(new CheckpointArchive(db, other).save(id(100), checkpoint(other, 10)), 'created');
  }));

test('checkpoint table refuses a distinct record at 4096 entries', () =>
  fixture((db) => {
    for (let w = 0; w < 16; w++) {
      const s = { ...scope, workspaceId: id(10000 + w) };
      fillCheckpoints(new CheckpointArchive(db, s), s);
    }
    assert.equal(count(db, 'mterm_checkpoint_archive_v1'), 4096);
    assert.throws(() => new CheckpointArchive(db, scope).save(id(100), checkpoint(scope, 10)), /LIMIT/);
    const first = { ...scope, workspaceId: id(10000) };
    const existing = new CheckpointArchive(db, first);
    assert.equal(existing.save(id(100), checkpoint(first, 10)), 'existing');
    assert.deepEqual(existing.read(id(10), id(100), revision), checkpoint(first, 10));
  }));

async function competingWrites(file, jobs) {
  const workers = [];
  let timer;
  try {
    return await new Promise((resolve, reject) => {
      const results = [];
      let ready = 0;
      timer = setTimeout(() => reject(new Error('FIXTURE_TIMEOUT')), 12000);
      for (const job of jobs) {
        const worker = new Worker(new URL('./fixtures/continuity-capacity-worker.mjs', import.meta.url), {
          workerData: { file, ...job },
        });
        workers.push(worker);
        let finished = false;
        worker.on('message', (message) => {
          if (message.ready) {
            ready++;
            if (ready === jobs.length) for (const item of workers) item.postMessage('go');
          } else {
            finished = true;
            results.push(message.result);
            if (results.length === jobs.length) resolve(results);
          }
        });
        worker.on('error', reject);
        worker.on('exit', (code) => {
          if (!finished) reject(new Error('FIXTURE_EXIT_' + code));
        });
      }
    });
  } finally {
    clearTimeout(timer);
    await Promise.all(workers.map((worker) => worker.terminate()));
  }
}

async function diskFixture(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'mterm-capacity-fixture-'));
  const file = join(dir, 'capacity.sqlite');
  const db = new DatabaseSync(file);
  try {
    await fn(db, file);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

test('competing workspace writers cannot both take the final tenant slot', async () =>
  diskFixture(async (db, file) => {
    const store = new WorkspaceMetadataStore(db, tenant);
    for (let n = 100; n < 227; n++) store.record(workspace(tenant, n));
    const jobs = [227, 228].map((n) => ({ kind: 'workspace', scope: tenant, record: workspace(tenant, n) }));
    const results = await competingWrites(file, jobs);
    assert.deepEqual(results.sort(), ['WORKSPACE_RECORD_LIMIT', 'created']);
    assert.equal(count(db, 'mterm_workspace_records_v1'), 128);
    assert.deepEqual(store.get(id(100)), workspace(tenant, 100));
  }));

test('competing audit writers cannot both take the final workspace slot', async () =>
  diskFixture(async (db, file) => {
    const store = new AuditReceiptStore(db, scope);
    for (let n = 100; n < 355; n++) store.record(receipt(scope, n));
    const jobs = [355, 356].map((n) => ({ kind: 'receipt', scope, record: receipt(scope, n) }));
    const results = await competingWrites(file, jobs);
    assert.deepEqual(results.sort(), ['AUDIT_RECEIPT_LIMIT', 'created']);
    assert.equal(count(db, 'mterm_audit_receipts_v1'), 256);
    assert.deepEqual(store.get(id(100)), receipt(scope, 100));
  }));

test('competing checkpoint writers on different tasks cannot exceed the workspace limit', async () =>
  diskFixture(async (db, file) => {
    const store = new CheckpointArchive(db, scope);
    for (let t = 10; t < 14; t++) {
      for (let n = 100; n < (t === 13 ? 163 : 164); n++) store.save(id(n), checkpoint(scope, t));
    }
    const jobs = [14, 15].map((n) => ({
      kind: 'checkpoint',
      scope,
      record: checkpoint(scope, n),
      checkpointId: id(100),
    }));
    const results = await competingWrites(file, jobs);
    assert.deepEqual(results.sort(), ['CHECKPOINT_ARCHIVE_LIMIT', 'created']);
    assert.equal(count(db, 'mterm_checkpoint_archive_v1'), 256);
    assert.deepEqual(store.read(id(10), id(100), revision), checkpoint(scope, 10));
  }));
