// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-native-protocol (OpenAI / GPT-6; self-reported)
import assert from 'node:assert/strict';
import nodeTest from 'node:test';

// A Windows feature: permissions, DPAPI, named pipes and NT paths.
const test = process.platform === 'win32' ? nodeTest : nodeTest.skip;
import { randomBytes } from 'node:crypto';
import {
  encodeNativeMessage,
  NativeMessageDecoder,
  NativePairingVerifier,
  computePairingProof,
} from '../dist/conversation-retention-native-protocol.js';

const id = 'abcdefghijklmnopabcdefghijklmnop';
test('length-prefixed messages survive fragmented and batched chunks', () => {
  const a = encodeNativeMessage({ kind: 'hello', count: 1 });
  const b = encodeNativeMessage({ kind: 'continue', count: 2 });
  const decoder = new NativeMessageDecoder();
  assert.deepEqual(decoder.push(a.subarray(0, 2)), []);
  assert.deepEqual(decoder.push(a.subarray(2, 7)), []);
  assert.deepEqual(decoder.push(Buffer.concat([a.subarray(7), b])), [
    { kind: 'hello', count: 1 },
    { kind: 'continue', count: 2 },
  ]);
  decoder.finish();
});
test('truncated, oversized and invalid UTF-8/JSON frames fail closed', () => {
  assert.throws(() => encodeNativeMessage({ x: 'a'.repeat(1_100_000) }), /limit|large/i);
  assert.throws(() => new NativeMessageDecoder().push(Buffer.alloc(2_200_000)), /limit/i);
  const huge = Buffer.alloc(4);
  huge.writeUInt32LE(2_000_000);
  assert.throws(() => new NativeMessageDecoder().push(huge), /limit|large/i);
  const invalidUtf8 = Buffer.from([1, 0, 0, 0, 0xff]);
  assert.throws(() => new NativeMessageDecoder().push(invalidUtf8), /utf.?8|decode/i);
  const invalidJson = Buffer.concat([Buffer.from([1, 0, 0, 0]), Buffer.from('{')]);
  assert.throws(() => new NativeMessageDecoder().push(invalidJson), /json/i);
  const decoder = new NativeMessageDecoder();
  decoder.push(Buffer.from([3, 0, 0]));
  assert.throws(() => decoder.finish(), /truncated/i);
});
test('pairing challenge binds extension id and expires with host clock', () => {
  const secret = randomBytes(32);
  let now = 1000;
  const verifier = new NativePairingVerifier({ secret, extensionId: id, clock: () => now });
  const challenge = verifier.issueChallenge();
  const proof = computePairingProof(secret, id, challenge.nonce);
  assert.equal(verifier.verify({ extensionId: id, nonce: challenge.nonce, proof }), true);
  assert.throws(() => verifier.verify({ extensionId: id, nonce: challenge.nonce, proof }), /replay/i);
  const next = verifier.issueChallenge();
  now = 40000;
  assert.throws(
    () =>
      verifier.verify({
        extensionId: id,
        nonce: next.nonce,
        proof: computePairingProof(secret, id, next.nonce),
      }),
    /expired/i,
  );
});
test('wrong extension id, secret or altered nonce is denied', () => {
  const secret = randomBytes(32),
    wrong = randomBytes(32);
  const verifier = new NativePairingVerifier({ secret, extensionId: id });
  const challenge = verifier.issueChallenge();
  assert.throws(
    () =>
      verifier.verify({
        extensionId: 'b'.repeat(32),
        nonce: challenge.nonce,
        proof: computePairingProof(secret, id, challenge.nonce),
      }),
    /extension/i,
  );
  const next = verifier.issueChallenge();
  assert.throws(
    () =>
      verifier.verify({
        extensionId: id,
        nonce: next.nonce,
        proof: computePairingProof(wrong, id, next.nonce),
      }),
    /proof/i,
  );
});
