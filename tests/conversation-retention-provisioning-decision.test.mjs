// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-provisioning-decision (OpenAI / GPT-6; self-reported)
import nodeTest from 'node:test';

// A Windows feature: permissions, DPAPI, named pipes and NT paths.
const test = process.platform === 'win32' ? nodeTest : nodeTest.skip;
import assert from 'node:assert/strict';
import { assessSecureProvisioningDecision } from '../dist/conversation-retention-provisioning-decision.js';

const now = '2026-11-16T23:59:00.000Z';
const positive = () => ({
  schemaVersion: 1,
  checkedAt: now,
  ownerProvenanceVerified: true,
  targetIdentityPinned: true,
  preflightAccepted: true,
  rollbackVerified: true,
  recoveryVerified: true,
  exclusiveLeaseHeld: true,
  pathIntegrityVerified: true,
  evidenceSha256: 'a'.repeat(64),
});
test('untrusted or absent evidence refuses external review and never authorizes mutation', () => {
  for (const value of [
    null,
    {},
    { ...positive(), ownerProvenanceVerified: false },
    { ...positive(), preflightAccepted: false },
  ]) {
    const result = assessSecureProvisioningDecision(value, now);
    assert.equal(result.applyAuthorized, false);
    assert.equal(result.readyForIndependentReview, false);
    assert.ok(result.blockers.length);
  }
});
test('synthetic complete evidence can only become review-ready, never executable approval', () => {
  const result = assessSecureProvisioningDecision(positive(), now);
  assert.deepEqual(result, {
    readyForIndependentReview: true,
    applyAuthorized: false,
    blockers: [],
  });
  assert.equal('command' in result, false);
  assert.equal('root' in result, false);
});
test('stale future and malformed evidence fail closed', () => {
  for (const value of [
    { ...positive(), checkedAt: '2026-11-16T23:00:00.000Z' },
    { ...positive(), checkedAt: '2026-11-17T00:10:00.000Z' },
    { ...positive(), evidenceSha256: 'bad' },
    { ...positive(), secret: 'must not be accepted' },
  ]) {
    const result = assessSecureProvisioningDecision(value, now);
    assert.equal(result.readyForIndependentReview, false);
    assert.equal(result.applyAuthorized, false);
  }
});
test('each missing independent guarantee blocks review', () => {
  for (const key of [
    'ownerProvenanceVerified',
    'targetIdentityPinned',
    'preflightAccepted',
    'rollbackVerified',
    'recoveryVerified',
    'exclusiveLeaseHeld',
    'pathIntegrityVerified',
  ]) {
    const result = assessSecureProvisioningDecision({ ...positive(), [key]: false }, now);
    assert.equal(result.readyForIndependentReview, false, key);
    assert.ok(result.blockers.includes(key), key);
  }
});
