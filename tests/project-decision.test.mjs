// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  encodeDecision,
  verifyDecision,
  verifyDecisionBytes,
  ProjectDecisionStore,
} from '../dist/continuity/project-decision.js';

const id = (n) => '12345678-1234-4234-8234-' + String(n).padStart(12, '0');
const scope = { ownerId: id(1), projectId: id(2), clientId: id(3), workspaceId: id(4) };
const note = Buffer.from('Synthetic reviewed design note');
const evidence = Buffer.from('Synthetic sanitized test receipt');
const sha = (data) => createHash('sha256').update(data).digest('hex');
const record = {
  schemaVersion: 1,
  ...scope,
  decisionId: id(5),
  repositoryId: id(6),
  sourceRevision: 'a'.repeat(40),
  recordedAt: '2026-12-10T19:00:00.000Z',
  basis: 'observed',
  disposition: 'recorded',
  noteSha256: sha(note),
  evidence: [{ id: id(7), kind: 'test_receipt', sha256: sha(evidence) }],
};
const expected = {
  ...scope,
  decisionId: record.decisionId,
  repositoryId: record.repositoryId,
  sourceRevision: record.sourceRevision,
};
const fixture = (fn) => {
  const db = new DatabaseSync(':memory:');
  try {
    fn(new ProjectDecisionStore(db, scope), db);
  } finally {
    db.close();
  }
};

test('canonical metadata round trip pins scope, repository, revision and decision', () => {
  const e = encodeDecision(record);
  assert.equal(e.sha256, sha(e.json));
  assert.deepEqual(verifyDecision(e.json, e.sha256, expected), record);
  assert.deepEqual(encodeDecision({ ...record }), e);
});

test('observation, model summary and unresolved hypothesis remain distinct', () => {
  for (const basis of ['observed', 'model_summary', 'hypothesis']) {
    const entry = { ...record, basis, disposition: basis === 'hypothesis' ? 'unresolved' : 'recorded' };
    const e = encodeDecision(entry);
    assert.equal(verifyDecision(e.json, e.sha256, expected).basis, basis);
  }
  assert.throws(() => encodeDecision({ ...record, evidence: [] }));
  const unresolved = { ...record, basis: 'hypothesis', disposition: 'unresolved', evidence: [] };
  assert.deepEqual(
    verifyDecision(encodeDecision(unresolved).json, encodeDecision(unresolved).sha256, expected),
    unresolved,
  );
});

test('strict metadata rejects raw notes, instructions, paths, grants and credential fields', () => {
  for (const extra of [
    { note: 'synthetic' },
    { instructions: 'synthetic' },
    { path: '/synthetic' },
    { permissions: ['read'] },
    { token: 'synthetic' },
    { command: 'synthetic' },
  ]) {
    assert.throws(() => encodeDecision({ ...record, ...extra }), /INVALID_PROJECT_DECISION/);
  }
  assert.throws(() =>
    encodeDecision({ ...record, evidence: [{ ...record.evidence[0], path: 'synthetic' }] }),
  );
});

test('invalid types, duplicate evidence IDs and excessive evidence lists are rejected', () => {
  for (const patch of [
    { schemaVersion: 2 },
    { decisionId: '../x' },
    { repositoryId: 'repo' },
    { sourceRevision: 'main' },
    { recordedAt: '2026-02-30T00:00:00.000Z' },
    { basis: 'trusted' },
    { disposition: 'approved' },
    { noteSha256: 'bad' },
    { evidence: [record.evidence[0], record.evidence[0]] },
    { evidence: Array.from({ length: 17 }, (_, i) => ({ ...record.evidence[0], id: id(100 + i) })) },
    { evidence: [{ ...record.evidence[0], kind: 'unknown' }] },
  ])
    assert.throws(() => encodeDecision({ ...record, ...patch }), /INVALID_PROJECT_DECISION/);
});

test('accessor metadata and sparse evidence arrays fail without invoking getters', () => {
  let invoked = false;
  const bad = { ...record };
  Object.defineProperty(bad, 'basis', {
    enumerable: true,
    get() {
      invoked = true;
      return 'observed';
    },
  });
  assert.throws(() => encodeDecision(bad));
  const entries = new Array(1);
  Object.defineProperty(entries, '0', {
    enumerable: true,
    get() {
      invoked = true;
      return record.evidence[0];
    },
  });
  assert.throws(() => encodeDecision({ ...record, evidence: entries }));
  assert.throws(() => encodeDecision({ ...record, evidence: new Array(1) }));
  assert.equal(invoked, false);
});

test('corruption, noncanonical JSON, oversized records and stale expected scope fail', () => {
  const e = encodeDecision(record);
  assert.throws(() => verifyDecision(e.json, '0'.repeat(64), expected), /INTEGRITY/);
  const duplicate = e.json.replace('"schemaVersion":1', '"schemaVersion":1,"schemaVersion":1');
  assert.throws(() => verifyDecision(duplicate, sha(duplicate), expected));
  assert.throws(() => verifyDecision(' '.repeat(8193), sha(' '.repeat(8193)), expected));
  for (const key of [
    'ownerId',
    'projectId',
    'clientId',
    'workspaceId',
    'decisionId',
    'repositoryId',
    'sourceRevision',
  ]) {
    const wrong = key === 'sourceRevision' ? 'b'.repeat(40) : id(99);
    assert.throws(() => verifyDecision(e.json, e.sha256, { ...expected, [key]: wrong }), /SCOPE/);
  }
});

test('caller-provided note and evidence bytes must match exact pinned digest', () => {
  const e = encodeDecision(record);
  assert.doesNotThrow(() => verifyDecisionBytes(e.json, e.sha256, expected, null, note));
  assert.doesNotThrow(() => verifyDecisionBytes(e.json, e.sha256, expected, id(7), evidence));
  assert.throws(() => verifyDecisionBytes(e.json, e.sha256, expected, id(7), note), /BYTES_MISMATCH/);
  assert.throws(() => verifyDecisionBytes(e.json, e.sha256, expected, id(99), evidence), /UNKNOWN_EVIDENCE/);
  assert.throws(
    () =>
      verifyDecisionBytes(e.json, e.sha256, { ...expected, sourceRevision: 'b'.repeat(40) }, id(7), evidence),
    /SCOPE/,
  );
  assert.throws(() => verifyDecisionBytes(e.json, e.sha256, expected, null, Buffer.alloc(1048577)));
  assert.throws(() => verifyDecisionBytes(e.json, e.sha256, expected, null, 'text'));
});

test('immutable store retains only metadata, not supplied note or evidence content', () =>
  fixture((store, db) => {
    assert.equal(store.get(record.decisionId, record.repositoryId, record.sourceRevision), undefined);
    assert.equal(store.record(record), 'created');
    assert.equal(store.record({ ...record }), 'existing');
    assert.deepEqual(store.get(record.decisionId, record.repositoryId, record.sourceRevision), record);
    const row = db.prepare('SELECT json FROM mterm_project_decisions_v1').get();
    assert.equal(row.json.includes(note.toString()), false);
    assert.equal(row.json.includes(evidence.toString()), false);
    assert.throws(() => store.record({ ...record, disposition: 'superseded' }), /CONFLICT/);
  }));

test('scope and revision are bound on every store read and record', () =>
  fixture((store, db) => {
    store.record(record);
    for (const key of Object.keys(scope)) {
      const other = new ProjectDecisionStore(db, { ...scope, [key]: id(99) });
      assert.equal(other.get(record.decisionId, record.repositoryId, record.sourceRevision), undefined);
      assert.throws(() => other.record(record), /SCOPE/);
    }
    assert.throws(() => store.get(record.decisionId, record.repositoryId, 'b'.repeat(40)), /SCOPE/);
    assert.throws(() => store.get(record.decisionId, id(99), record.sourceRevision), /SCOPE/);
  }));

test('corrupt persisted bytes fail on read and duplicate recording', () =>
  fixture((store, db) => {
    store.record(record);
    db.prepare('UPDATE mterm_project_decisions_v1 SET digest = ?').run('0'.repeat(64));
    assert.throws(
      () => store.get(record.decisionId, record.repositoryId, record.sourceRevision),
      /INTEGRITY/,
    );
    assert.throws(() => store.record(record), /INTEGRITY/);
  }));

test('workspace quota refuses distinct entries and preserves identical duplicates', () =>
  fixture((store, db) => {
    for (let n = 100; n < 228; n++) assert.equal(store.record({ ...record, decisionId: id(n) }), 'created');
    assert.equal(store.record({ ...record, decisionId: id(100) }), 'existing');
    assert.throws(() => store.record({ ...record, decisionId: id(228) }), /LIMIT/);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM mterm_project_decisions_v1').get().n, 128);
    assert.deepEqual(store.get(id(100), record.repositoryId, record.sourceRevision), {
      ...record,
      decisionId: id(100),
    });
  }));

test('global table quota refuses additional records without evicting any workspace history', () =>
  fixture((_, db) => {
    for (let w = 0; w < 32; w++) {
      const s = { ...scope, workspaceId: id(10000 + w) };
      const store = new ProjectDecisionStore(db, s);
      for (let n = 100; n < 228; n++) store.record({ ...record, ...s, decisionId: id(n) });
    }
    const fresh = { ...scope, workspaceId: id(20000) };
    assert.throws(() => new ProjectDecisionStore(db, fresh).record({ ...record, ...fresh }), /LIMIT/);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM mterm_project_decisions_v1').get().n, 4096);
    const first = { ...scope, workspaceId: id(10000) };
    assert.equal(
      new ProjectDecisionStore(db, first).record({ ...record, ...first, decisionId: id(100) }),
      'existing',
    );
  }));

test('decision records survive fixture database reopening', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mterm-decision-fixture-'));
  try {
    const file = join(dir, 'decisions.sqlite');
    const first = new DatabaseSync(file);
    try {
      new ProjectDecisionStore(first, scope).record(record);
    } finally {
      first.close();
    }
    const second = new DatabaseSync(file);
    try {
      assert.deepEqual(
        new ProjectDecisionStore(second, scope).get(
          record.decisionId,
          record.repositoryId,
          record.sourceRevision,
        ),
        record,
      );
    } finally {
      second.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
