// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-process-instance (OpenAI / GPT-6; self-reported)
import assert from 'node:assert/strict';
import nodeTest from 'node:test';

// A Windows feature: permissions, DPAPI, named pipes and NT paths.
const test = process.platform === 'win32' ? nodeTest : nodeTest.skip;
import { reviewProcessInstance } from '../dist/conversation-retention-process-instance.js';

const baseline = {
  pid: 1048,
  creationFiletime: '133000000000000000',
  imagePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  observationHandle: 'a'.repeat(32),
};
function check(left, right, expected) {
  const result = reviewProcessInstance(left, right);
  assert.equal(result.status, expected);
  assert.equal(result.processAuthenticated, false);
  assert.equal(result.permitsRecording, false);
  assert.equal(result.permitsAclMutation, false);
}
test('stable synthetic held-process observations remain candidate only', () => {
  check(baseline, { ...baseline, imagePath: baseline.imagePath.toUpperCase() }, 'candidate-review-only');
});
test('PID reuse and handle replacement fail closed', () => {
  for (const replacement of [
    { ...baseline, creationFiletime: '133000000000000001' },
    { ...baseline, pid: 2048 },
    { ...baseline, observationHandle: 'b'.repeat(32) },
    { ...baseline, imagePath: 'C:\\Other\\chrome.exe' },
  ])
    check(baseline, replacement, 'changed');
});
test('invalid FILETIME, absent handle and untrusted extra flags fail closed', () => {
  for (const malformed of [
    null,
    {},
    { ...baseline, creationFiletime: '-1' },
    { ...baseline, creationFiletime: '0' },
    { ...baseline, observationHandle: 'raw-win32-handle' },
    { ...baseline, confirmedBrowser: true },
    { ...baseline, pid: 0 },
  ])
    check(baseline, malformed, 'invalid');
});
