// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-preflight-review (OpenAI / GPT-6; self-reported)
import nodeTest from 'node:test';

// A Windows feature: permissions, DPAPI, named pipes and NT paths.
const test = process.platform === 'win32' ? nodeTest : nodeTest.skip;
import assert from 'node:assert/strict';
import { mkdtemp, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  captureReadOnlyProvisioningReview,
  reviewProvisioningEvidence,
} from '../dist/conversation-retention-preflight-review.js';
import { summarizeProvisioningEvidence } from '../dist/conversation-retention-provisioning-evidence.js';
import { buildConsentProvisioningPlan } from '../dist/conversation-retention-provisioning-preview.js';

const at = '2026-11-16T23:59:00.000Z';
const root = () => mkdtemp(join(tmpdir(), 'mterm-preflight-review-'));
const evidenceFor = (reason) =>
  summarizeProvisioningEvidence(
    buildConsentProvisioningPlan(
      ['root', 'authority', 'gaps'].map((role) => ({ role, exists: true, reason })),
    ),
    at,
  );

test('positive synthetic ACL evidence does not fake owner provenance or rollback guarantees', () => {
  const result = reviewProvisioningEvidence(evidenceFor('approved'), at);
  assert.equal(result.decision.readyForIndependentReview, false);
  assert.equal(result.decision.applyAuthorized, false);
  assert.equal(result.observations.preflightAccepted, true);
  for (const key of [
    'ownerProvenanceVerified',
    'targetIdentityPinned',
    'rollbackVerified',
    'recoveryVerified',
    'exclusiveLeaseHeld',
    'pathIntegrityVerified',
  ])
    assert.equal(result.observations[key], false);
});

test('negative ACL evidence blocks preflight and all unproven guarantees', () => {
  const result = reviewProvisioningEvidence(evidenceFor('unprotected_acl'), at);
  assert.equal(result.observations.preflightAccepted, false);
  assert.ok(result.decision.blockers.includes('preflightAccepted'));
  assert.equal(result.decision.applyAuthorized, false);
});

test('live disposable Windows review reports no authorization, no filesystem writes', async () => {
  const directory = await root();
  const report = await captureReadOnlyProvisioningReview(directory, () => at);
  assert.equal(report.decision.readyForIndependentReview, false);
  assert.equal(report.decision.applyAuthorized, false);
  assert.equal(report.evidence.applied, false);
  assert.ok(!JSON.stringify(report).includes(directory));
  await assert.rejects(stat(join(directory, 'coverage-authority')), { code: 'ENOENT' });
  await assert.rejects(stat(join(directory, 'coverage-gaps')), { code: 'ENOENT' });
});

test('malformed or tampered evidence is rejected without review-ready result', () => {
  const evidence = evidenceFor('approved');
  assert.throws(() => reviewProvisioningEvidence({ ...evidence, sha256: '0'.repeat(64) }, at), /integrity/i);
  assert.throws(() => reviewProvisioningEvidence({ ...evidence, applied: true }, at), /Invalid|integrity/i);
});
