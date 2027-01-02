// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-entrypoint-boundary (OpenAI / GPT-6; self-reported)
import assert from 'node:assert/strict';
import nodeTest from 'node:test';

// A Windows feature: permissions, DPAPI, named pipes and NT paths.
const test = process.platform === 'win32' ? nodeTest : nodeTest.skip;
import { randomBytes } from 'node:crypto';
import { mkdtemp, readdir, readFile, stat, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { NativeHostSession } from '../dist/conversation-retention-native-host.js';
import {
  NativeMessageDecoder,
  computePairingProof,
  encodeNativeMessage,
} from '../dist/conversation-retention-native-protocol.js';

const extensionId = 'abcdefghijklmnopabcdefghijklmnop';
async function exchange(host, input) {
  const frames = await host.receive(encodeNativeMessage(input));
  const decoder = new NativeMessageDecoder();
  const replies = frames.flatMap((frame) => decoder.push(frame));
  decoder.finish();
  return replies[0];
}

test('claimed browser/OS origin fields never activate source-only native host', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'mterm-origin-boundary-')));
  const secret = randomBytes(32);
  const host = new NativeHostSession({ localRoot: root, secret, extensionId });
  const challenge = await exchange(host, {
    type: 'hello',
    observedTransportExtensionId: extensionId,
    observedOsCallerFingerprint: 'a'.repeat(64),
    ownerApproved: true,
  });
  assert.equal(challenge.type, 'challenge');
  const paired = await exchange(host, {
    type: 'proof',
    extensionId,
    nonce: challenge.nonce,
    proof: computePairingProof(secret, extensionId, challenge.nonce),
    observedTransportExtensionId: extensionId,
    observedOsCallerFingerprint: 'a'.repeat(64),
    ownerApproved: true,
    enableRecording: true,
  });
  assert.equal(paired.ok, true);
  assert.equal(host.recordingEnabled, false);
  assert.deepEqual(await exchange(host, { type: 'enableRecording', ownerApproved: true }), {
    ok: false,
    error: 'invalid_state',
  });
  assert.equal(host.recordingEnabled, false);
  assert.deepEqual(await readdir(root), []);
  host.close();
});

test('source-only adapter and host expose no native registration or extension launcher', async () => {
  const repo = new URL('../', import.meta.url);
  const [browser, stdio, host] = await Promise.all([
    readFile(new URL('src/conversation-retention-browser-adapter.ts', repo), 'utf8'),
    readFile(new URL('src/conversation-retention-stdio.ts', repo), 'utf8'),
    readFile(new URL('src/conversation-retention-native-host.ts', repo), 'utf8'),
  ]);
  assert.match(
    browser,
    /real DOM querying, permission consent and visibility proof belong to a future extension/,
  );
  assert.match(stdio, /No executable entrypoint, pairing secret loader,/);
  assert.doesNotMatch(
    browser + stdio + host,
    /chrome\.runtime\.connectNative|browser\.runtime\.connectNative|allowed_origins|registerNativeHost/,
  );
  for (const relative of ['extension/manifest.json', 'browser-extension/manifest.json']) {
    await assert.rejects(stat(new URL(relative, repo)), { code: 'ENOENT' });
  }
});
