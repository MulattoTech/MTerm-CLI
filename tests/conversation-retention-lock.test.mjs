// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-lock-recovery (OpenAI / GPT-6; self-reported)
import nodeTest from 'node:test';

// A Windows feature: permissions, DPAPI, named pipes and NT paths.
const test = process.platform === 'win32' ? nodeTest : nodeTest.skip;
import assert from 'node:assert/strict';
import { mkdtemp, readFile, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { PairingLockRecovery } from '../dist/conversation-retention-lock.js';
import { PairingSecretStore } from '../dist/conversation-retention-secret.js';

const root = () => mkdtemp(join(tmpdir(), 'mterm-lockdiag-'));
const lock = (folder) => join(folder, 'pairing-secret.v1.lock');
const writeOwner = async (folder, pid) => {
  await writeFile(
    lock(folder),
    JSON.stringify({ schemaVersion: 1, pid, token: randomUUID(), createdAt: Date.now() }),
  );
  const old = new Date(Date.now() - 120_000);
  await utimes(lock(folder), old, old);
};

test('absent and malformed locks are diagnosed without deleting anything', async () => {
  const folder = await root(),
    inspector = new PairingLockRecovery(folder);
  assert.equal((await inspector.inspect()).status, 'absent');
  assert.equal(await inspector.recover({ confirmation: 'RECOVER-VERIFIED-ORPHAN' }), false);
  await writeFile(lock(folder), 'malformed');
  assert.equal((await inspector.inspect()).status, 'unknown');
  await assert.rejects(inspector.recover({ confirmation: 'RECOVER-VERIFIED-ORPHAN' }), /unverified/i);
  assert.equal(await readFile(lock(folder), 'utf8'), 'malformed');
});

test('live owner lock is never recovered even when old and explicitly confirmed', async () => {
  const folder = await root(),
    inspector = new PairingLockRecovery(folder);
  await writeOwner(folder, process.pid);
  assert.equal((await inspector.inspect()).status, 'owner_alive');
  await assert.rejects(inspector.recover({ confirmation: 'RECOVER-VERIFIED-ORPHAN' }), /unverified/i);
  assert.ok((await readFile(lock(folder), 'utf8')).includes(String(process.pid)));
});

test('confirmed synthetic orphan can be removed, but not without explicit confirmation', async () => {
  const folder = await root(),
    inspector = new PairingLockRecovery(folder);
  await writeOwner(folder, 2147483000);
  assert.equal((await inspector.inspect()).status, 'orphaned');
  await assert.rejects(inspector.recover({ confirmation: 'no' }), /confirmation/i);
  assert.equal(await inspector.recover({ confirmation: 'RECOVER-VERIFIED-ORPHAN' }), true);
  assert.equal((await inspector.inspect()).status, 'absent');
});

test('active secret-store command writes observable owner metadata', async () => {
  const folder = await root();
  const store = new PairingSecretStore(folder, {
    seal: async (bytes) => Buffer.from(bytes),
    open: async (bytes) => Buffer.from(bytes),
  });
  let release;
  const hold = new Promise((resolve) => {
    release = resolve;
  });
  let started;
  const observed = new Promise((resolve) => {
    started = resolve;
  });
  const creation = store.withActiveGeneration(1, async () => {});
  await assert.rejects(creation);
  // Hold the real store lock during protector invocation.
  const slow = new PairingSecretStore(folder, {
    seal: async (bytes) => {
      started();
      await hold;
      return Buffer.from(bytes);
    },
    open: async (bytes) => Buffer.from(bytes),
  });
  const pending = slow.create();
  await observed;
  assert.equal((await new PairingLockRecovery(folder).inspect()).status, 'owner_alive');
  release();
  await pending;
  assert.equal((await new PairingLockRecovery(folder).inspect()).status, 'absent');
});
