// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { encodeReceipt, verifyReceipt, AuditReceiptStore } from '../dist/continuity/audit-receipt.js';

const id = (n) => '12345678-1234-4234-8234-' + String(n).padStart(12, '0');
const scope = { ownerId: id(1), projectId: id(2), clientId: id(3), workspaceId: id(4) };
const record = {
  schemaVersion: 1,
  ...scope,
  receiptId: id(5),
  operationId: id(6),
  sessionId: id(7),
  sourceRevision: 'a'.repeat(40),
  contractSha256: 'b'.repeat(64),
  observedAt: '2026-12-10T19:00:00.000Z',
  outcome: 'observed_success',
  elapsedMs: 15,
  evidenceId: id(8),
  evidenceSha256: 'c'.repeat(64),
};
const expected = { ...scope, receiptId: record.receiptId };
const digest = (json) => createHash('sha256').update(json, 'utf8').digest('hex');

test('canonical receipt round trip binds the exact receipt and scope', () => {
  const encoded = encodeReceipt(record);
  assert.equal(encoded.sha256, digest(encoded.json));
  assert.deepEqual(verifyReceipt(encoded.json, encoded.sha256, expected), record);
  assert.deepEqual(encodeReceipt({ ...record }), encoded);
});

test('only bounded retrospective metadata is accepted', () => {
  for (const extra of [
    { command: 'synthetic' },
    { args: {} },
    { result: 'synthetic' },
    { authorization: {} },
    { path: '/synthetic' },
    { credential: 'synthetic-secret' },
  ]) {
    assert.throws(() => encodeReceipt({ ...record, ...extra }), /INVALID_AUDIT_RECEIPT/);
  }
});

test('rejects unsupported versions, malformed identifiers, timestamps and digests', () => {
  for (const patch of [
    { schemaVersion: 2 },
    { operationId: 'operation' },
    { sessionId: '../session' },
    { sourceRevision: 'main' },
    { contractSha256: 'wrong' },
    { observedAt: '2026-02-30T00:00:00.000Z' },
    { outcome: 'execute' },
    { elapsedMs: -1 },
    { elapsedMs: 1.5 },
    { elapsedMs: 86400001 },
    { evidenceSha256: 'bad' },
    { evidenceId: null },
    { evidenceId: null, evidenceSha256: null },
  ]) {
    assert.throws(() => encodeReceipt({ ...record, ...patch }), /INVALID_AUDIT_RECEIPT/);
  }
});

test('uncertain observation is explicit and can omit evidence without implying success', () => {
  const unknown = { ...record, outcome: 'unknown', evidenceId: null, evidenceSha256: null, elapsedMs: null };
  const e = encodeReceipt(unknown);
  assert.deepEqual(verifyReceipt(e.json, e.sha256, expected), unknown);
  for (const outcome of ['observed_failure', 'observed_denied', 'observed_cancelled']) {
    const entry = { ...record, outcome };
    const e = encodeReceipt(entry);
    assert.deepEqual(verifyReceipt(e.json, e.sha256, expected), entry);
  }
});

test('rejects corruption, duplicate JSON keys, oversized data and incorrect scope', () => {
  const e = encodeReceipt(record);
  assert.throws(() => verifyReceipt(e.json, '0'.repeat(64), expected), /INTEGRITY/);
  const duplicate = e.json.replace('"schemaVersion":1', '"schemaVersion":1,"schemaVersion":1');
  assert.throws(() => verifyReceipt(duplicate, digest(duplicate), expected));
  const padded = e.json + ' ';
  assert.throws(() => verifyReceipt(padded, digest(padded), expected));
  const huge = ' '.repeat(4097);
  assert.throws(() => verifyReceipt(huge, digest(huge), expected));
  for (const key of ['ownerId', 'projectId', 'clientId', 'workspaceId', 'receiptId']) {
    assert.throws(() => verifyReceipt(e.json, e.sha256, { ...expected, [key]: id(99) }), /SCOPE/);
  }
});

test('accessor input is rejected without invoking it', () => {
  let invoked = false;
  const x = { ...record };
  Object.defineProperty(x, 'outcome', {
    enumerable: true,
    get() {
      invoked = true;
      return 'unknown';
    },
  });
  assert.throws(() => encodeReceipt(x));
  assert.equal(invoked, false);
});

test('SQLite receipts survive independent database reopening', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mterm-audit-fixture-'));
  try {
    const file = join(dir, 'audit.sqlite');
    const first = new DatabaseSync(file);
    try {
      const store = new AuditReceiptStore(first, scope);
      assert.equal(store.get(record.receiptId), undefined);
      assert.equal(store.record(record), 'created');
      assert.equal(store.record({ ...record }), 'existing');
    } finally {
      first.close();
    }
    const second = new DatabaseSync(file);
    try {
      assert.deepEqual(new AuditReceiptStore(second, scope).get(record.receiptId), record);
    } finally {
      second.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('receipt identity is immutable and conflicting bytes cannot replace an observation', () => {
  const db = new DatabaseSync(':memory:');
  try {
    const store = new AuditReceiptStore(db, scope);
    store.record(record);
    assert.throws(() => store.record({ ...record, outcome: 'observed_failure' }), /CONFLICT/);
    assert.deepEqual(store.get(record.receiptId), record);
    const later = { ...record, receiptId: id(10), outcome: 'observed_failure' };
    assert.equal(store.record(later), 'created');
    assert.deepEqual(store.get(later.receiptId), later);
  } finally {
    db.close();
  }
});

test('store does not return or accept metadata in a different supplied scope', () => {
  const db = new DatabaseSync(':memory:');
  try {
    new AuditReceiptStore(db, scope).record(record);
    for (const key of Object.keys(scope)) {
      const other = new AuditReceiptStore(db, { ...scope, [key]: id(99) });
      assert.equal(other.get(record.receiptId), undefined);
      assert.throws(() => other.record(record), /SCOPE/);
    }
  } finally {
    db.close();
  }
});

test('corrupted stored metadata is rejected even during duplicate receipt recording', () => {
  const db = new DatabaseSync(':memory:');
  try {
    const store = new AuditReceiptStore(db, scope);
    store.record(record);
    db.prepare('UPDATE mterm_audit_receipts_v1 SET digest = ?').run('0'.repeat(64));
    assert.throws(() => store.get(record.receiptId), /INTEGRITY/);
    assert.throws(() => store.record(record), /INTEGRITY/);
  } finally {
    db.close();
  }
});

test('invalid receipt leaves the database without a row', () => {
  const db = new DatabaseSync(':memory:');
  try {
    const store = new AuditReceiptStore(db, scope);
    assert.throws(() => store.record({ ...record, elapsedMs: -1 }));
    assert.equal(store.get(record.receiptId), undefined);
  } finally {
    db.close();
  }
});
