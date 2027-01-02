// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-native-host (OpenAI / GPT-6; self-reported)
import assert from 'node:assert/strict';
import nodeTest from 'node:test';

// A Windows feature: permissions, DPAPI, named pipes and NT paths.
const test = process.platform === 'win32' ? nodeTest : nodeTest.skip;
import { randomBytes } from 'node:crypto';
import { mkdtemp, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { NativeHostSession } from '../dist/conversation-retention-native-host.js';
import {
  encodeNativeMessage,
  NativeMessageDecoder,
  computePairingProof,
} from '../dist/conversation-retention-native-protocol.js';

const extensionId = 'abcdefghijklmnopabcdefghijklmnop';
const root = () => mkdtemp(join(tmpdir(), 'mterm-native-host-'));
const envelope = () => ({
  conversationId: 'conversation-native-1',
  title: 'Native Host Test',
  project: null,
  url: 'https://chatgpt.com/c/conversation-native-1',
  attachments: [],
  observedAt: '2026-11-16T12:00:00.000Z',
});
const observation = () => ({
  conversationId: 'conversation-native-1',
  messageId: 'message-one',
  source: 'chatgpt-web',
  role: 'user',
  content: 'hello',
  status: 'final',
  observedAt: '2026-11-16T12:00:00.000Z',
});
async function exchange(host, message) {
  const frames = await host.receive(encodeNativeMessage(message));
  const decoder = new NativeMessageDecoder();
  const values = frames.flatMap((f) => decoder.push(f));
  decoder.finish();
  return values[0];
}
test('requires hello, proof, and explicit host enable before record', async () => {
  const folder = await root(),
    secret = randomBytes(32);
  const host = new NativeHostSession({ localRoot: folder, secret, extensionId });
  assert.equal(
    (
      await exchange(host, {
        type: 'record',
        nonce: 'nonce-1',
        envelope: envelope(),
        observation: observation(),
      })
    ).ok,
    false,
  );
  const challenge = await exchange(host, { type: 'hello' });
  assert.equal(challenge.type, 'challenge');
  const proof = computePairingProof(secret, extensionId, challenge.nonce);
  assert.equal(
    (await exchange(host, { type: 'proof', extensionId, nonce: challenge.nonce, proof })).ok,
    true,
  );
  assert.equal(
    (
      await exchange(host, {
        type: 'record',
        nonce: 'nonce-1',
        envelope: envelope(),
        observation: observation(),
      })
    ).ok,
    false,
  );
  assert.deepEqual(await readdir(folder), []);
  host.enableRecording();
  assert.equal(
    (
      await exchange(host, {
        type: 'record',
        nonce: 'nonce-2',
        envelope: envelope(),
        observation: observation(),
      })
    ).ok,
    true,
  );
  assert.equal(
    (
      await exchange(host, {
        type: 'record',
        nonce: 'nonce-2',
        envelope: envelope(),
        observation: observation(),
      })
    ).ok,
    false,
  );
});
test('recording status turns false exactly when owner session expires', async () => {
  const folder = await root();
  const secret = randomBytes(32);
  let now = 1_800_000_000_000;
  const host = new NativeHostSession({ localRoot: folder, secret, extensionId, clock: () => now });
  try {
    const challenge = await exchange(host, { type: 'hello' });
    const proof = computePairingProof(secret, extensionId, challenge.nonce);
    assert.equal(
      (await exchange(host, { type: 'proof', extensionId, nonce: challenge.nonce, proof })).ok,
      true,
    );
    host.enableRecording();
    assert.equal(host.recordingEnabled, true);
    now += 59_999;
    assert.equal(host.recordingEnabled, true);
    now += 1;
    assert.equal(host.recordingEnabled, false);
    assert.equal(
      (
        await exchange(host, {
          type: 'record',
          nonce: 'nonce-expired',
          envelope: envelope(),
          observation: observation(),
        })
      ).ok,
      false,
    );
    assert.deepEqual(await readdir(folder), []);
  } finally {
    host.close();
  }
});

test('invalid proof locks session and cannot retry challenge', async () => {
  const folder = await root(),
    secret = randomBytes(32);
  const host = new NativeHostSession({ localRoot: folder, secret, extensionId });
  const challenge = await exchange(host, { type: 'hello' });
  assert.equal(
    (await exchange(host, { type: 'proof', extensionId, nonce: challenge.nonce, proof: '0'.repeat(64) })).ok,
    false,
  );
  assert.equal((await exchange(host, { type: 'hello' })).ok, false);
});
test('new host session starts disabled and cannot reuse previous handshake', async () => {
  const folder = await root(),
    secret = randomBytes(32);
  const one = new NativeHostSession({ localRoot: folder, secret, extensionId });
  const challenge = await exchange(one, { type: 'hello' });
  const two = new NativeHostSession({ localRoot: folder, secret, extensionId });
  assert.equal(
    (
      await exchange(two, {
        type: 'proof',
        extensionId,
        nonce: challenge.nonce,
        proof: computePairingProof(secret, extensionId, challenge.nonce),
      })
    ).ok,
    false,
  );
  assert.equal(two.recordingEnabled, false);
});
test('malformed binary frame fails closed and cannot resume processing', async () => {
  const host = new NativeHostSession({ localRoot: await root(), secret: randomBytes(32), extensionId });
  await assert.rejects(host.receive(Buffer.from([255, 255, 255, 255])), /limit/i);
  assert.equal((await exchange(host, { type: 'hello' })).ok, false);
});
