// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-authorization-candidate (OpenAI / GPT-6; self-reported)
import assert from 'node:assert/strict';
import nodeTest from 'node:test';

// A Windows feature: permissions, DPAPI, named pipes and NT paths.
const test = process.platform === 'win32' ? nodeTest : nodeTest.skip;
import { CaptureAuthorizationCandidateReview } from '../dist/conversation-retention-authorization-candidate.js';

const extensionId = 'abcdefghijklmnopabcdefghijklmnop';
const sessionId = 'a'.repeat(64);
const ownerConsentNonce = 'b'.repeat(48);
const now = 1_800_000_000_000;
const claims = { extensionId, sessionId, ownerConsentNonce, observedAtMs: now - 100 };
const probes = () => ({
  observeOrigin: async () => extensionId,
  observeOwnerConsent: async () => ({ sessionId, nonce: ownerConsentNonce }),
});
const denied = (value) => {
  assert.equal(value.ownerAuthenticated, false);
  assert.equal(value.browserOriginAuthenticated, false);
  assert.equal(value.recordingAuthorized, false);
  assert.equal(value.aclMutationAuthorized, false);
};
const inspect = (input, overrides = {}) =>
  new CaptureAuthorizationCandidateReview({ ...probes(), ...overrides }, () => now).inspect(input);

test('matching synthetic owner/browser evidence is review-only and one-shot', async () => {
  const reviewer = new CaptureAuthorizationCandidateReview(probes(), () => now);
  const first = await reviewer.inspect(claims);
  assert.equal(first.status, 'candidate-review-only');
  denied(first);
  const replay = await reviewer.inspect(claims);
  assert.equal(replay.status, 'missing');
  denied(replay);
});

test('mismatched session, consent nonce and browser origin fail closed', async () => {
  for (const changed of [
    { observeOrigin: async () => 'c'.repeat(32) },
    { observeOwnerConsent: async () => ({ sessionId: 'd'.repeat(64), nonce: ownerConsentNonce }) },
    { observeOwnerConsent: async () => ({ sessionId, nonce: 'e'.repeat(48) }) },
  ]) {
    const finding = await inspect(claims, changed);
    assert.equal(finding.status, 'mismatch');
    denied(finding);
  }
});

test('stale, future and invalid timestamps fail before probes run', async () => {
  for (const observedAtMs of [now - 501, now + 1, 0, Number.MAX_SAFE_INTEGER + 1]) {
    let called = false;
    const finding = await inspect(
      { ...claims, observedAtMs },
      {
        observeOrigin: async () => {
          called = true;
          return extensionId;
        },
      },
    );
    assert.equal(finding.status, Number.isSafeInteger(observedAtMs) ? 'expired' : 'missing');
    assert.equal(called, false);
    denied(finding);
  }
});

test('malformed claims, probe failure and absent owner consent never authorize', async () => {
  for (const input of [null, {}, { ...claims, ownerApproved: true }, { ...claims, extensionId: 'invalid' }]) {
    const finding = await inspect(input);
    assert.equal(finding.status, 'missing');
    denied(finding);
  }
  for (const changed of [
    { observeOwnerConsent: async () => null },
    { observeOrigin: async () => null },
    {
      observeOwnerConsent: async () => {
        throw new Error('unavailable');
      },
    },
  ]) {
    const finding = await inspect(claims, changed);
    assert.equal(finding.status, 'missing');
    denied(finding);
  }
  assert.throws(() => new CaptureAuthorizationCandidateReview({}), /probes/);
});
