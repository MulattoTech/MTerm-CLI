// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-secret (OpenAI / GPT-6; self-reported)
import assert from 'node:assert/strict';
import nodeTest from 'node:test';

// Needs Windows (named pipes, DPAPI, whoami, NT paths).
const test = process.platform === 'win32' ? nodeTest : nodeTest.skip;
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PairingSecretStore, WindowsDpapiProtector } from '../dist/conversation-retention-secret.js';

const root = () => mkdtemp(join(tmpdir(), 'mterm-secret-'));
test('real CurrentUser DPAPI round-trip protects synthetic bytes', async () => {
  const protector = new WindowsDpapiProtector();
  const plain = Buffer.alloc(32, 42);
  const protectedBytes = await protector.seal(plain);
  assert.notDeepEqual(protectedBytes, plain);
  assert.deepEqual(await protector.open(protectedBytes), plain);
});
test('creation never writes plaintext, and rotation changes key generation', async () => {
  const folder = await root(),
    store = new PairingSecretStore(folder, new WindowsDpapiProtector());
  const one = await store.create();
  assert.equal(one.generation, 1);
  const secretOne = await store.load();
  const onDisk = await readFile(join(folder, 'pairing-secret.v1.json'), 'utf8');
  assert.ok(!onDisk.includes(secretOne.toString('hex')));
  const two = await store.rotate();
  assert.equal(two.generation, 2);
  const secretTwo = await store.load();
  assert.notDeepEqual(secretTwo, secretOne);
});
test('revoked secrets fail closed on load and cannot silently reactivate', async () => {
  const folder = await root(),
    store = new PairingSecretStore(folder, new WindowsDpapiProtector());
  await store.create();
  await store.revoke();
  await assert.rejects(store.load(), /revoked/i);
  await assert.rejects(store.rotate(), /revoked/i);
});
test('corrupt ciphertext fails closed without plaintext fallback', async () => {
  const folder = await root(),
    store = new PairingSecretStore(folder, new WindowsDpapiProtector());
  await store.create();
  const { writeFile } = await import('node:fs/promises');
  await writeFile(
    join(folder, 'pairing-secret.v1.json'),
    '{"schemaVersion":1,"state":"active","generation":1,"protected":"invalid"}',
  );
  await assert.rejects(store.load());
});
test('protection failure does not persist a pairing secret', async () => {
  const folder = await root();
  const store = new PairingSecretStore(folder, {
    seal: async () => {
      throw new Error('protection unavailable');
    },
    open: async () => {
      throw new Error('unavailable');
    },
  });
  await assert.rejects(store.create(), /protection unavailable/);
  await assert.rejects(readFile(join(folder, 'pairing-secret.v1.json')));
});
