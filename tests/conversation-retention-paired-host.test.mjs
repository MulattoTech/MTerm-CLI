// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-paired-host (OpenAI / GPT-6; self-reported)
import assert from 'node:assert/strict';
import nodeTest from 'node:test';

// Needs Windows (named pipes, DPAPI, whoami, NT paths).
const test = process.platform === 'win32' ? nodeTest : nodeTest.skip;
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PairingSecretStore, WindowsDpapiProtector } from '../dist/conversation-retention-secret.js';
import { PairedNativeHost } from '../dist/conversation-retention-paired-host.js';
import {
  encodeNativeMessage,
  NativeMessageDecoder,
  computePairingProof,
} from '../dist/conversation-retention-native-protocol.js';

const extensionId = 'abcdefghijklmnopabcdefghijklmnop';
const root = () => mkdtemp(join(tmpdir(), 'mterm-paired-host-'));
async function exchange(host, message) {
  const frames = await host.receive(encodeNativeMessage(message));
  const decoder = new NativeMessageDecoder();
  const out = frames.flatMap((f) => decoder.push(f));
  decoder.finish();
  return { value: out[0], raw: Buffer.concat(frames) };
}
test('current protected key pairs but key bytes never appear on protocol output', async () => {
  const folder = await root(),
    store = new PairingSecretStore(folder, new WindowsDpapiProtector());
  await store.create();
  const secret = await store.load();
  const host = await PairedNativeHost.create({ store, localRoot: folder, extensionId });
  const challenge = (await exchange(host, { type: 'hello' })).value;
  const proof = computePairingProof(secret, extensionId, challenge.nonce);
  const paired = await exchange(host, { type: 'proof', extensionId, nonce: challenge.nonce, proof });
  assert.equal(paired.value.ok, true);
  assert.ok(!paired.raw.includes(secret));
  assert.ok(!paired.raw.toString('utf8').includes(secret.toString('hex')));
  secret.fill(0);
  host.close();
});
test('rotation invalidates an already paired session before next command', async () => {
  const folder = await root(),
    store = new PairingSecretStore(folder, new WindowsDpapiProtector());
  await store.create();
  const secret = await store.load();
  const host = await PairedNativeHost.create({ store, localRoot: folder, extensionId });
  const challenge = (await exchange(host, { type: 'hello' })).value;
  await exchange(host, {
    type: 'proof',
    extensionId,
    nonce: challenge.nonce,
    proof: computePairingProof(secret, extensionId, challenge.nonce),
  });
  await host.enableRecording();
  await store.rotate();
  const result = await exchange(host, { type: 'ping' });
  assert.equal(result.value.ok, false);
  assert.match(result.value.error, /changed|revoked/i);
  secret.fill(0);
  host.close();
});
test('revocation denies old and newly opened host sessions', async () => {
  const folder = await root(),
    store = new PairingSecretStore(folder, new WindowsDpapiProtector());
  await store.create();
  const host = await PairedNativeHost.create({ store, localRoot: folder, extensionId });
  await store.revoke();
  const result = await exchange(host, { type: 'hello' });
  assert.equal(result.value.ok, false);
  await assert.rejects(PairedNativeHost.create({ store, localRoot: folder, extensionId }), /revoked/i);
  host.close();
});
test('tampered or unavailable credential state fails closed', async () => {
  const folder = await root(),
    store = new PairingSecretStore(folder, new WindowsDpapiProtector());
  await assert.rejects(PairedNativeHost.create({ store, localRoot: folder, extensionId }));
});

function deferred() {
  let release;
  const promise = new Promise((resolve) => {
    release = resolve;
  });
  return { promise, release };
}

test('rotation cannot cross an in-flight authenticated host command', async () => {
  const folder = await root();
  const store = new PairingSecretStore(folder, new WindowsDpapiProtector());
  await store.create();
  const host = await PairedNativeHost.create({ store, localRoot: folder, extensionId });
  const started = deferred(),
    finish = deferred();
  const originalReceive = host.host.receive.bind(host.host);
  host.host.receive = async (bytes) => {
    started.release();
    await finish.promise;
    return originalReceive(bytes);
  };
  const pending = exchange(host, { type: 'hello' });
  await started.promise;
  await assert.rejects(store.rotate(), (error) => error.code === 'EEXIST');
  finish.release();
  const challenge = await pending;
  assert.equal(challenge.value.type, 'challenge');
  await store.rotate();
  const denied = await exchange(host, { type: 'ping' });
  assert.equal(denied.value.ok, false);
  host.close();
});

test('revocation cannot cross an in-flight authenticated host command', async () => {
  const folder = await root();
  const store = new PairingSecretStore(folder, new WindowsDpapiProtector());
  await store.create();
  const host = await PairedNativeHost.create({ store, localRoot: folder, extensionId });
  const started = deferred(),
    finish = deferred();
  const originalReceive = host.host.receive.bind(host.host);
  host.host.receive = async (bytes) => {
    started.release();
    await finish.promise;
    return originalReceive(bytes);
  };
  const pending = exchange(host, { type: 'hello' });
  await started.promise;
  await assert.rejects(store.revoke(), (error) => error.code === 'EEXIST');
  finish.release();
  assert.equal((await pending).value.type, 'challenge');
  await store.revoke();
  assert.equal((await exchange(host, { type: 'ping' })).value.ok, false);
  host.close();
});

test('a concurrent command encountering the exclusive lease fails closed without outputting credentials', async () => {
  const folder = await root();
  const store = new PairingSecretStore(folder, new WindowsDpapiProtector());
  await store.create();
  const host = await PairedNativeHost.create({ store, localRoot: folder, extensionId });
  const started = deferred(),
    finish = deferred();
  const originalReceive = host.host.receive.bind(host.host);
  host.host.receive = async (bytes) => {
    started.release();
    await finish.promise;
    return originalReceive(bytes);
  };
  const first = exchange(host, { type: 'hello' });
  await started.promise;
  const second = await exchange(host, { type: 'ping' });
  assert.equal(second.value.ok, false);
  finish.release();
  await first;
  assert.equal((await exchange(host, { type: 'ping' })).value.error, 'closed');
});
