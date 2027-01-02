// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-launch-context (OpenAI / GPT-6; self-reported)
import assert from 'node:assert/strict';
import nodeTest from 'node:test';

// A Windows feature: permissions, DPAPI, named pipes and NT paths.
const test = process.platform === 'win32' ? nodeTest : nodeTest.skip;
import { LaunchContextInspector } from '../dist/conversation-retention-launch-context.js';

const extensionId = 'abcdefghijklmnopabcdefghijklmnop';
const fingerprint = 'a'.repeat(64);
const claims = { extensionId, nativeCallerFingerprint: fingerprint };
const probes = () => ({
  observeBrowserExtensionId: async () => extensionId,
  observeNativeCallerFingerprint: async () => fingerprint,
});
const denied = (result) => {
  assert.equal(result.browserOriginAuthenticated, false);
  assert.equal(result.osCallerAuthenticated, false);
  assert.equal(result.permitsRecording, false);
  assert.equal(result.permitsAclMutation, false);
};

test('matching synthetic probe observations remain review-only and one-shot', async () => {
  const inspector = new LaunchContextInspector(probes());
  const first = await inspector.inspect(claims);
  assert.equal(first.status, 'candidate-review-only');
  denied(first);
  const replay = await inspector.inspect(claims);
  assert.equal(replay.status, 'missing');
  denied(replay);
});

test('mismatched independent observations fail closed', async () => {
  for (const changed of [
    { ...probes(), observeBrowserExtensionId: async () => 'b'.repeat(32) },
    { ...probes(), observeNativeCallerFingerprint: async () => 'b'.repeat(64) },
  ]) {
    const result = await new LaunchContextInspector(changed).inspect(claims);
    assert.equal(result.status, 'mismatch');
    denied(result);
  }
});

test('missing, malformed, extra and thrown observations deny without activation', async () => {
  for (const input of [null, {}, { ...claims, ownerApproved: true }, { ...claims, extensionId: 'bad' }]) {
    const result = await new LaunchContextInspector(probes()).inspect(input);
    assert.equal(result.status, 'missing');
    denied(result);
  }
  for (const changed of [
    { ...probes(), observeBrowserExtensionId: async () => null },
    { ...probes(), observeNativeCallerFingerprint: async () => 'malformed' },
    {
      ...probes(),
      observeBrowserExtensionId: async () => {
        throw new Error('unavailable');
      },
    },
  ]) {
    const result = await new LaunchContextInspector(changed).inspect(claims);
    assert.equal(result.status, 'missing');
    denied(result);
  }
  assert.throws(() => new LaunchContextInspector({}), /probes/);
});
