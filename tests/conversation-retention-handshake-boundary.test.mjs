// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-handshake-boundary (OpenAI / GPT-6; self-reported)
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, readdir, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import nodeTest from 'node:test';

// A Windows feature: permissions, DPAPI, named pipes and NT paths.
const test = process.platform === 'win32' ? nodeTest : nodeTest.skip;
import { NativeHostSession } from '../dist/conversation-retention-native-host.js';
import { LaunchContextInspector } from '../dist/conversation-retention-launch-context.js';
import { reviewNativeOriginArgv } from '../dist/conversation-retention-native-origin-argv.js';
import {
  NativeMessageDecoder,
  computePairingProof,
  encodeNativeMessage,
} from '../dist/conversation-retention-native-protocol.js';

const extensionId = 'abcdefghijklmnopabcdefghijklmnop';
const fingerprint = 'a'.repeat(64);
async function exchange(host, message) {
  const frames = await host.receive(encodeNativeMessage(message));
  const decoder = new NativeMessageDecoder();
  const response = frames.flatMap((frame) => decoder.push(frame))[0];
  decoder.finish();
  return response;
}
const record = {
  type: 'record',
  nonce: 'nonce-test',
  envelope: {
    conversationId: 'conversation-handshake-1',
    title: 'Synthetic Handshake',
    project: null,
    url: 'https://chatgpt.com/c/conversation-handshake-1',
    attachments: [],
    observedAt: '2026-11-16T12:00:00.000Z',
  },
  observation: {
    conversationId: 'conversation-handshake-1',
    messageId: 'message-one',
    source: 'chatgpt-web',
    role: 'user',
    content: 'synthetic only',
    status: 'final',
    observedAt: '2026-11-16T12:00:00.000Z',
  },
};

test('matching origin claims and valid pairing cannot implicitly enable recording', async () => {
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'mterm-handshake-review-')));
  const secret = randomBytes(32);
  const host = new NativeHostSession({ localRoot: directory, secret, extensionId });
  try {
    const origin = reviewNativeOriginArgv(['chrome-extension://' + extensionId + '/'], extensionId);
    const launch = await new LaunchContextInspector({
      observeBrowserExtensionId: async () => extensionId,
      observeNativeCallerFingerprint: async () => fingerprint,
    }).inspect({ extensionId, nativeCallerFingerprint: fingerprint });
    assert.equal(origin.status, 'candidate-review-only');
    assert.equal(launch.status, 'candidate-review-only');
    assert.equal(origin.permitsRecording, false);
    assert.equal(launch.permitsRecording, false);

    const challenge = await exchange(host, { type: 'hello' });
    const proof = computePairingProof(secret, extensionId, challenge.nonce);
    assert.equal(
      (await exchange(host, { type: 'proof', extensionId, nonce: challenge.nonce, proof })).ok,
      true,
    );
    assert.equal(host.recordingEnabled, false);
    assert.equal((await exchange(host, record)).ok, false);
    assert.deepEqual(await readdir(directory), []);
  } finally {
    host.close();
  }
});

test('a replayed or malformed synthetic launch context cannot enable a fresh host', async () => {
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'mterm-handshake-review-')));
  const host = new NativeHostSession({ localRoot: directory, secret: randomBytes(32), extensionId });
  try {
    const inspector = new LaunchContextInspector({
      observeBrowserExtensionId: async () => extensionId,
      observeNativeCallerFingerprint: async () => fingerprint,
    });
    assert.equal(
      (await inspector.inspect({ extensionId, nativeCallerFingerprint: fingerprint })).status,
      'candidate-review-only',
    );
    assert.equal(
      (await inspector.inspect({ extensionId, nativeCallerFingerprint: fingerprint })).status,
      'missing',
    );
    assert.equal(
      reviewNativeOriginArgv(['chrome-extension://' + 'b'.repeat(32) + '/'], extensionId).status,
      'invalid',
    );
    assert.equal(host.recordingEnabled, false);
    assert.equal((await exchange(host, record)).ok, false);
    assert.deepEqual(await readdir(directory), []);
  } finally {
    host.close();
  }
});

test('protocol enable or forged owner claims never activate a paired session', async () => {
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'mterm-handshake-review-')));
  const secret = randomBytes(32);
  const host = new NativeHostSession({ localRoot: directory, secret, extensionId });
  try {
    const challenge = await exchange(host, { type: 'hello' });
    const proof = computePairingProof(secret, extensionId, challenge.nonce);
    assert.equal(
      (await exchange(host, { type: 'proof', extensionId, nonce: challenge.nonce, proof })).ok,
      true,
    );
    for (const request of [
      { type: 'enableRecording', ownerApproved: true },
      { type: 'enable', consent: true },
      { type: 'record', ...record, ownerApproved: true },
    ]) {
      assert.equal((await exchange(host, request)).ok, false);
      assert.equal(host.recordingEnabled, false);
    }
    assert.deepEqual(await readdir(directory), []);
  } finally {
    host.close();
  }
});

test('owner-side disable immediately revokes a synthetic paired recording session', async () => {
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'mterm-handshake-review-')));
  const secret = randomBytes(32);
  const host = new NativeHostSession({ localRoot: directory, secret, extensionId });
  try {
    const challenge = await exchange(host, { type: 'hello' });
    const proof = computePairingProof(secret, extensionId, challenge.nonce);
    assert.equal(
      (await exchange(host, { type: 'proof', extensionId, nonce: challenge.nonce, proof })).ok,
      true,
    );
    // Deliberate test-only owner-side direct invocation; never a protocol request.
    host.enableRecording();
    assert.equal(host.recordingEnabled, true);
    host.disableRecording();
    assert.equal(host.recordingEnabled, false);
    assert.equal((await exchange(host, record)).ok, false);
    assert.deepEqual(await readdir(directory), []);
    host.close();
    assert.equal(host.recordingEnabled, false);
    assert.equal((await exchange(host, { type: 'ping' })).ok, false);
    assert.throws(() => host.enableRecording(), /authenticated/i);
  } finally {
    host.close();
  }
});

test('disconnected synthetic host cannot reuse a paired handshake or owner enable', async () => {
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'mterm-handshake-review-')));
  const secret = randomBytes(32);
  const host = new NativeHostSession({ localRoot: directory, secret, extensionId });
  const challenge = await exchange(host, { type: 'hello' });
  const proof = computePairingProof(secret, extensionId, challenge.nonce);
  assert.equal(
    (await exchange(host, { type: 'proof', extensionId, nonce: challenge.nonce, proof })).ok,
    true,
  );
  host.enableRecording();
  host.finishInput();
  assert.equal(host.recordingEnabled, false);
  assert.equal((await exchange(host, record)).ok, false);
  assert.throws(() => host.enableRecording(), /authenticated/i);
  const fresh = new NativeHostSession({ localRoot: directory, secret, extensionId });
  try {
    assert.equal(
      (await exchange(fresh, { type: 'proof', extensionId, nonce: challenge.nonce, proof })).ok,
      false,
    );
    assert.equal(fresh.recordingEnabled, false);
    assert.deepEqual(await readdir(directory), []);
  } finally {
    host.close();
    fresh.close();
  }
});
