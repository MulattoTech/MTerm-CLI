// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-native-origin-argv (OpenAI / GPT-6; self-reported)
import assert from 'node:assert/strict';
import nodeTest from 'node:test';

// A Windows feature: permissions, DPAPI, named pipes and NT paths.
const test = process.platform === 'win32' ? nodeTest : nodeTest.skip;
import { reviewNativeOriginArgv } from '../dist/conversation-retention-native-origin-argv.js';

const id = 'abcdefghijklmnopabcdefghijklmnop';
const origin = 'chrome-extension://' + id + '/';
const denied = (value) => {
  assert.equal(value.browserAuthenticated, false);
  assert.equal(value.osCallerAuthenticated, false);
  assert.equal(value.permitsRecording, false);
  assert.equal(value.permitsAclMutation, false);
};

test('documented Chromium and Edge host arguments are candidates only', () => {
  for (const args of [[origin], [origin, '--parent-window=0'], [origin, '--parent-window=12345678']]) {
    const result = reviewNativeOriginArgv(args, id);
    assert.equal(result.status, 'candidate-review-only');
    assert.equal(result.claimedExtensionId, id);
    denied(result);
  }
});

test('forged or malformed launch arguments fail closed', () => {
  for (const args of [
    null,
    {},
    [],
    ['https://chatgpt.com'],
    ['chrome-extension://' + id],
    ['chrome-extension://' + 'b'.repeat(32) + '/'],
    [origin, '--parent-window=-1'],
    [origin, '--parent-window=0x11'],
    [origin, '--parent-window=1', 'extra'],
    [origin, '--parent-window=0002'],
    [origin, '--parent-window=' + '9'.repeat(21)],
    ['node.exe', origin],
    [origin, { ownerApproved: true }],
  ]) {
    const result = reviewNativeOriginArgv(args, id);
    assert.equal(result.status, 'invalid');
    assert.equal(result.claimedExtensionId, null);
    denied(result);
  }
  assert.equal(reviewNativeOriginArgv([origin], 'invalid').status, 'invalid');
});

test('launch argument candidate does not imply OS process or browser provenance', () => {
  const forgedByArbitraryProcess = reviewNativeOriginArgv([origin, '--parent-window=0'], id);
  assert.equal(forgedByArbitraryProcess.status, 'candidate-review-only');
  denied(forgedByArbitraryProcess);
});
