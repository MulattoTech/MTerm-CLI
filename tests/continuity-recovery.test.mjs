// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { RootPolicy } from '../dist/policy.js';
import { WorkspaceMetadataStore } from '../dist/continuity/workspace-record.js';

const script = fileURLToPath(new URL('./fixtures/continuity-recovery-session.mjs', import.meta.url));
function run(mode, dir) {
  const r = spawnSync(process.execPath, [script, mode, dir], {
    encoding: 'utf8',
    timeout: 15000,
    maxBuffer: 65536,
    windowsHide: true,
  });
  assert.ifError(r.error);
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}
function fixture(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'mterm-continuity-recovery-')));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('separate process recovers scoped historical records and verifies manual handoff source consistency', (t) => {
  const dir = fixture(t);
  const first = run('seed', dir);
  const second = run('verify', dir);
  assert.equal(first.phase, 'seed');
  assert.equal(second.phase, 'verify');
  assert.equal(second.sha256, first.sha256);
  assert.equal(second.manualReviewRequired, true);
  assert.equal(second.accepted, false);
});

test('reopened process rejects a corrupted checkpoint instead of restoring it', (t) => {
  const dir = fixture(t);
  run('seed', dir);
  const db = new DatabaseSync(join(dir, 'fixture.sqlite'));
  try {
    db.prepare('UPDATE mterm_checkpoint_archive_v1 SET digest = ?').run('0'.repeat(64));
  } finally {
    db.close();
  }
  assert.equal(run('reject-corrupt', dir).phase, 'reject-corrupt');
});

test('metadata listing does not alter the existing trusted root policy or its current guard', async (t) => {
  const dir = fixture(t);
  const allowed = join(dir, 'allowed');
  const other = join(dir, 'other');
  mkdirSync(allowed);
  mkdirSync(other);
  writeFileSync(join(allowed, 'fixture.txt'), 'synthetic');
  const policy = await RootPolicy.create(allowed);
  const db = new DatabaseSync(':memory:');
  try {
    const id = (n) => '12345678-1234-4234-8234-' + String(n).padStart(12, '0');
    const tenant = { ownerId: id(1), projectId: id(2), clientId: id(3) };
    const store = new WorkspaceMetadataStore(db, tenant);
    store.record({
      schemaVersion: 1,
      ...tenant,
      workspaceId: id(4),
      rootBindingId: id(5),
      sourceRevision: 'a'.repeat(40),
      observedAt: '2026-12-10T19:00:00.000Z',
    });
    const root = policy.root;
    assert.equal(store.listObservations().length, 1);
    assert.equal(policy.root, root);
    assert.equal(await policy.resolve('fixture.txt'), join(root, 'fixture.txt'));
    assert.equal(policy.inside(other), false);
    policy.setAccessGuard(() => {
      throw new Error('Synthetic denial');
    });
    assert.equal(store.listObservations().length, 1);
    await assert.rejects(policy.resolve('fixture.txt'), { code: 'OUTSIDE_ROOT' });
    assert.equal(policy.inside(other), false);
  } finally {
    db.close();
  }
});
