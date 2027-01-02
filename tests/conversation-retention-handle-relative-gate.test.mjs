// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-handle-relative-gate (OpenAI / GPT-6; self-reported)
import nodeTest from 'node:test';

// A Windows feature: permissions, DPAPI, named pipes and NT paths.
const test = process.platform === 'win32' ? nodeTest : nodeTest.skip;
import assert from 'node:assert/strict';
import {
  reviewHandleRelativeProof,
  HANDLE_RELATIVE_GATES,
} from '../dist/conversation-retention-handle-relative-gate.js';

const complete = () => Object.fromEntries(HANDLE_RELATIVE_GATES.map((key) => [key, true]));
test('fully claimed evidence is review-only and never authorizes mutation', () => {
  const result = reviewHandleRelativeProof(complete());
  assert.equal(result.status, 'requires-independent-review');
  assert.deepEqual(result.missing, []);
  assert.equal(result.authorizesMutation, false);
  assert.equal(result.nativeBoundaryVerified, false);
});
test('each absent or false guarantee blocks review', () => {
  for (const gate of HANDLE_RELATIVE_GATES) {
    const claims = complete();
    claims[gate] = false;
    const result = reviewHandleRelativeProof(claims);
    assert.equal(result.status, 'no-go');
    assert.deepEqual(result.missing, [gate]);
    assert.equal(result.authorizesMutation, false);
  }
});
test('existing snapshot and absolute handle diagnostics stay no-go', () => {
  const claims = complete();
  claims.componentRelativeOpen = false;
  claims.reparseChainHeld = false;
  claims.trustedCallerProvenance = false;
  const result = reviewHandleRelativeProof(claims);
  assert.equal(result.status, 'no-go');
  assert.equal(result.nativeBoundaryVerified, false);
});
test('malformed and extra claims fail closed', () => {
  for (const claims of [
    null,
    {},
    { ...complete(), unexpected: true },
    { ...complete(), rootHandlePinned: 'true' },
  ]) {
    const result = reviewHandleRelativeProof(claims);
    assert.equal(result.status, 'no-go');
    assert.equal(result.authorizesMutation, false);
  }
});
