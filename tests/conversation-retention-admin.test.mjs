// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-owner-status (OpenAI / GPT-6; self-reported)
import assert from 'node:assert/strict';
import nodeTest from 'node:test';

// A Windows feature: permissions, DPAPI, named pipes and NT paths.
const test = process.platform === 'win32' ? nodeTest : nodeTest.skip;
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { OwnerConversationStatus } from '../dist/conversation-retention-admin.js';
import { PairingSecretStore } from '../dist/conversation-retention-secret.js';

const root = () => mkdtemp(join(tmpdir(), 'mterm-admin-'));
const protector = {
  seal: async (value) => Buffer.from(value),
  open: async (value) => Buffer.from(value),
};
const fixture = async (ownerCheck = () => true) => {
  const folder = await root();
  const store = new PairingSecretStore(folder, protector);
  const admin = new OwnerConversationStatus({ localRoot: folder, store, ownerCheck });
  return { folder, store, admin };
};

test('denied or throwing owner authorization reveals no credential or filesystem state', async () => {
  const denied = await fixture(() => false);
  await denied.store.create();
  const answer = await denied.admin.execute({ type: 'status' });
  assert.deepEqual(answer, { ok: false, error: 'unauthorized' });
  assert.deepEqual(await denied.admin.execute({ type: 'revoke' }), answer);
  const throws = await fixture(() => {
    throw new Error('private identity check');
  });
  assert.deepEqual(await throws.admin.execute({ type: 'status' }), answer);
});

test('exact read-only request refuses paths, rotation and lock recovery controls', async () => {
  const { admin, folder } = await fixture();
  for (const request of [
    { type: 'rotate' },
    { type: 'recover', confirmation: 'RECOVER-VERIFIED-ORPHAN' },
    { type: 'status', path: 'C:\\other' },
    { type: 'status', root: folder },
    null,
    [],
    {},
  ]) {
    assert.deepEqual(await admin.execute(request), { ok: false, error: 'invalid_request' });
  }
});

test('owner sees safe status transitions without secret bytes, paths or lock owner tokens', async () => {
  const { admin, store, folder } = await fixture();
  assert.deepEqual(await admin.execute({ type: 'status' }), {
    ok: true,
    credential: 'missing',
    lock: 'absent',
  });
  await store.create();
  const secret = await store.load();
  const active = await admin.execute({ type: 'status' });
  assert.deepEqual(active, { ok: true, credential: 'active', generation: 1, lock: 'absent' });
  const rendered = JSON.stringify(active);
  assert.ok(!rendered.includes(secret.toString('hex')));
  assert.ok(!rendered.includes(secret.toString('base64')));
  assert.ok(!rendered.includes(folder));
  await store.revoke();
  assert.deepEqual(await admin.execute({ type: 'status' }), {
    ok: true,
    credential: 'revoked',
    generation: 2,
    lock: 'absent',
  });
  secret.fill(0);
});

test('unreadable or malformed lock state is redacted as unknown', async () => {
  const { admin, folder } = await fixture();
  await writeFile(join(folder, 'pairing-secret.v1.lock'), '{invalid');
  assert.deepEqual(await admin.execute({ type: 'status' }), {
    ok: true,
    credential: 'missing',
    lock: 'unknown',
  });
  assert.equal(await readFile(join(folder, 'pairing-secret.v1.lock'), 'utf8'), '{invalid');
});
