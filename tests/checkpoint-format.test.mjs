// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { encodeCheckpoint, verifyCheckpoint } from '../dist/continuity/checkpoint-format.js';

const scope = {
  workspaceId: '12345678-1234-4234-8234-123456789abc',
  taskId: '12345678-1234-4234-8234-123456789abd',
  sourceRevision: 'a'.repeat(40),
};
const evidence = {
  id: '12345678-1234-4234-8234-123456789abe',
  sha256: 'b'.repeat(64),
};
const record = {
  schemaVersion: 1,
  ...scope,
  recordedAt: '2026-12-10T19:00:00.000Z',
  status: 'needs_reconciliation',
  evidence: [evidence],
};
const digest = (json) => createHash('sha256').update(json, 'utf8').digest('hex');

test('checkpoint metadata has deterministic exact-byte round trip', () => {
  const encoded = encodeCheckpoint(record);
  assert.equal(encoded.sha256, digest(encoded.json));
  assert.deepEqual(verifyCheckpoint(encoded.json, encoded.sha256, scope), record);
  assert.deepEqual(encodeCheckpoint({ ...record, evidence: [{ ...evidence }] }), encoded);
});

test('valid record never carries execution or permission payloads', () => {
  for (const key of ['command', 'payload', 'authorization', 'permissions', 'credentials']) {
    assert.throws(() => encodeCheckpoint({ ...record, [key]: {} }));
  }
  assert.throws(() => encodeCheckpoint({ ...record, evidence: [{ ...evidence, secret: 'synthetic' }] }));
});

test('unknown schema and invalid metadata fail closed', () => {
  for (const value of [
    { ...record, schemaVersion: 2 },
    { ...record, status: 'execute' },
    { ...record, workspaceId: '../workspace' },
    { ...record, sourceRevision: 'main' },
    { ...record, recordedAt: 'not-a-date' },
    { ...record, evidence: [{ ...evidence, sha256: 'invalid' }] },
    { ...record, evidence: [evidence, evidence] },
    { ...record, evidence: Array.from({ length: 65 }, () => evidence) },
    { ...record, status: 'completed_observed', evidence: [] },
  ]) {
    assert.throws(() => encodeCheckpoint(value));
  }
});

test('byte mutation, digest mismatch and malformed encoding fail', () => {
  const encoded = encodeCheckpoint(record);
  assert.throws(() => verifyCheckpoint(encoded.json + ' ', encoded.sha256, scope));
  assert.throws(() => verifyCheckpoint(encoded.json, '0'.repeat(64), scope));
  const malformed = '{';
  assert.throws(() => verifyCheckpoint(malformed, digest(malformed), scope));
  const oversized = ' '.repeat(16385);
  assert.throws(() => verifyCheckpoint(oversized, digest(oversized), scope));
});

test('scope mismatch and stale source revision fail even with correct digest', () => {
  const encoded = encodeCheckpoint(record);
  for (const expected of [
    { ...scope, workspaceId: evidence.id },
    { ...scope, taskId: evidence.id },
    { ...scope, sourceRevision: 'c'.repeat(40) },
  ]) {
    assert.throws(() => verifyCheckpoint(encoded.json, encoded.sha256, expected));
  }
});

test('canonical encoding rejects duplicated JSON keys and extra whitespace', () => {
  const encoded = encodeCheckpoint(record);
  const duplicate = encoded.json.replace('"schemaVersion":1', '"schemaVersion":1,"schemaVersion":1');
  assert.throws(() => verifyCheckpoint(duplicate, digest(duplicate), scope));
  const padded = encoded.json + '\n';
  assert.throws(() => verifyCheckpoint(padded, digest(padded), scope));
});
