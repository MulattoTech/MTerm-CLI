// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-caller-binding-review (OpenAI / GPT-6; self-reported)
import nodeTest from 'node:test';

// A Windows feature: permissions, DPAPI, named pipes and NT paths.
const test = process.platform === 'win32' ? nodeTest : nodeTest.skip;
import assert from 'node:assert/strict';
import { CallerBindingReview } from '../dist/conversation-retention-caller-binding-review.js';

const session = 'a'.repeat(32);
const nonce = 'b'.repeat(48);
const data = () => ({ sessionId: session, nonce, generation: 7, observedAtMs: 1000 });
const make = () => new CallerBindingReview({ sessionId: session, generation: 7, clock: () => 1000 });
test('first claim is review-only and consumes nonce; replay denied', () => {
  const review = make();
  const first = review.inspect(data());
  assert.equal(first.status, 'claims-consistent-review-only');
  assert.equal(first.callerAuthenticated, false);
  assert.equal(first.authorizesMutation, false);
  assert.equal(review.inspect(data()).status, 'no-go');
});
test('session and generation mismatch deny, including cross-session replay', () => {
  const review = make();
  assert.equal(review.inspect({ ...data(), sessionId: 'c'.repeat(32) }).status, 'no-go');
  assert.equal(review.inspect({ ...data(), generation: 8 }).status, 'no-go');
  assert.equal(review.inspect(data()).status, 'no-go');
});
test('expired, future, and malformed claims fail closed', () => {
  for (const claims of [
    { ...data(), observedAtMs: 0 },
    { ...data(), observedAtMs: 1001 },
    { ...data(), nonce: 'wrong' },
    { ...data(), extra: true },
    null,
  ]) {
    const review = make();
    assert.equal(review.inspect(claims).status, 'no-go');
    assert.equal(review.inspect(data()).status, 'no-go');
  }
});
test('closing witness invalidates subsequent claims', () => {
  const review = make();
  review.close();
  assert.deepEqual(review.inspect(data()), {
    status: 'no-go',
    callerAuthenticated: false,
    authorizesMutation: false,
  });
});
