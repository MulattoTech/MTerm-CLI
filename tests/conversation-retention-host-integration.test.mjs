// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-host-integration (OpenAI / GPT-6; self-reported)
import nodeTest from 'node:test';

// Needs Windows (named pipes, DPAPI, whoami, NT paths).
const test = process.platform === 'win32' ? nodeTest : nodeTest.skip;
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { NativeHostSession } from '../dist/conversation-retention-native-host.js';
import { PairedNativeHost } from '../dist/conversation-retention-paired-host.js';
import { PairingSecretStore, WindowsDpapiProtector } from '../dist/conversation-retention-secret.js';
import {
  computePairingProof,
  encodeNativeMessage,
  NativeMessageDecoder,
} from '../dist/conversation-retention-native-protocol.js';

const extensionId = 'abcdefghijklmnopabcdefghijklmnop';
const root = () => mkdtemp(join(tmpdir(), 'mterm-host-integration-'));
const exchange = async (host, request) => {
  const decoder = new NativeMessageDecoder();
  const replies = await host.receive(encodeNativeMessage(request));
  const values = replies.flatMap((frame) => decoder.push(frame));
  decoder.finish();
  return values[0];
};
test('fresh process-session requires a new challenge and opt-in even with same secret', async () => {
  const folder = await root(),
    secret = randomBytes(32);
  const first = new NativeHostSession({ localRoot: folder, secret, extensionId });
  const challenge = await exchange(first, { type: 'hello' });
  assert.equal(
    (
      await exchange(first, {
        type: 'proof',
        extensionId,
        nonce: challenge.nonce,
        proof: computePairingProof(secret, extensionId, challenge.nonce),
      })
    ).ok,
    true,
  );
  first.enableRecording();
  assert.equal(first.recordingEnabled, true);
  first.close();
  assert.equal(first.recordingEnabled, false);
  const next = new NativeHostSession({ localRoot: folder, secret, extensionId });
  assert.equal(next.recordingEnabled, false);
  assert.equal(
    (
      await exchange(next, {
        type: 'proof',
        extensionId,
        nonce: challenge.nonce,
        proof: computePairingProof(secret, extensionId, challenge.nonce),
      })
    ).ok,
    false,
  );
  assert.equal((await exchange(first, { type: 'ping' })).ok, false);
  assert.deepEqual(await readdir(folder), []);
});
test('credential rotation closes old host, fresh host starts disabled and old proof cannot pair', async () => {
  const folder = await root(),
    store = new PairingSecretStore(folder, new WindowsDpapiProtector());
  await store.create();
  const oldSecret = await store.load();
  const first = await PairedNativeHost.create({ store, localRoot: folder, extensionId });
  const challenge = await exchange(first, { type: 'hello' });
  assert.equal(
    (
      await exchange(first, {
        type: 'proof',
        extensionId,
        nonce: challenge.nonce,
        proof: computePairingProof(oldSecret, extensionId, challenge.nonce),
      })
    ).ok,
    true,
  );
  await first.enableRecording();
  await store.rotate();
  assert.equal((await exchange(first, { type: 'ping' })).ok, false);
  const next = await PairedNativeHost.create({ store, localRoot: folder, extensionId });
  assert.equal(
    (
      await exchange(next, {
        type: 'proof',
        extensionId,
        nonce: challenge.nonce,
        proof: computePairingProof(oldSecret, extensionId, challenge.nonce),
      })
    ).ok,
    false,
  );
  oldSecret.fill(0);
  next.close();
  first.close();
});
