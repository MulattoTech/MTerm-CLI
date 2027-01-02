// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-preflight-review (OpenAI / GPT-6; self-reported)
import {
  captureReadOnlyProvisioningEvidence,
  summarizeProvisioningEvidence,
  type ProvisioningEvidence,
} from './conversation-retention-provisioning-evidence.js';
import { buildConsentProvisioningPlan } from './conversation-retention-provisioning-preview.js';
import {
  assessSecureProvisioningDecision,
  type ProvisioningDecision,
} from './conversation-retention-provisioning-decision.js';

export type ReadOnlyProvisioningReview = {
  evidence: ProvisioningEvidence;
  observations: {
    ownerProvenanceVerified: false;
    targetIdentityPinned: false;
    preflightAccepted: boolean;
    rollbackVerified: false;
    recoveryVerified: false;
    exclusiveLeaseHeld: false;
    pathIntegrityVerified: false;
  };
  decision: ProvisioningDecision;
};

/**
 * Only ACL preflight readiness is independently observed. Every other
 * guarantee remains false rather than turning synthetic claims into authority.
 */
export function reviewProvisioningEvidence(
  evidence: ProvisioningEvidence,
  now: string,
): ReadOnlyProvisioningReview {
  let canonical: ProvisioningEvidence;
  try {
    canonical = summarizeProvisioningEvidence(
      buildConsentProvisioningPlan(
        evidence.directories.map((row) => ({
          role: row.role,
          exists: row.exists,
          reason: row.reason,
        })),
      ),
      evidence.observedAt,
    );
  } catch {
    throw new TypeError('Invalid provisioning evidence.');
  }
  if (JSON.stringify(canonical) !== JSON.stringify(evidence))
    throw new Error('Provisioning evidence integrity mismatch.');

  const observations = {
    ownerProvenanceVerified: false as const,
    targetIdentityPinned: false as const,
    preflightAccepted: evidence.ready,
    rollbackVerified: false as const,
    recoveryVerified: false as const,
    exclusiveLeaseHeld: false as const,
    pathIntegrityVerified: false as const,
  };
  const decision = assessSecureProvisioningDecision(
    {
      schemaVersion: 1,
      checkedAt: evidence.observedAt,
      evidenceSha256: evidence.sha256,
      ...observations,
    },
    now,
  );
  return { evidence, observations, decision };
}

/** Source-only read-only Windows preflight; never creates a grant or ACL mutation. */
export async function captureReadOnlyProvisioningReview(
  root: string,
  clock: () => string = () => new Date().toISOString(),
): Promise<ReadOnlyProvisioningReview> {
  const now = clock();
  const evidence = await captureReadOnlyProvisioningEvidence(root, () => now);
  return reviewProvisioningEvidence(evidence, now);
}
