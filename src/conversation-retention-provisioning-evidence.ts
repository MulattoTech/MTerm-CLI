// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-provisioning-evidence (OpenAI / GPT-6; self-reported)
import { createHash } from 'node:crypto';
import {
  buildConsentProvisioningPlan,
  previewConsentRootProvisioning,
  type ConsentProvisioningPreview,
} from './conversation-retention-provisioning-preview.js';

type EvidenceRole = 'root' | 'authority' | 'gaps';
type EvidenceRow = {
  role: EvidenceRole;
  exists: boolean;
  reason: string;
  action: string;
};
export type ProvisioningEvidence = {
  schemaVersion: 1;
  observedAt: string;
  ready: boolean;
  applied: false;
  policy: 'owner-system-administrators-protected-v1';
  directories: EvidenceRow[];
  sha256: string;
};

function validUtc(value: string): boolean {
  return (
    typeof value === 'string' &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString() === value
  );
}

/** A SHA-256 evidence checksum detects accidental changes; it is not a signature. */
export function summarizeProvisioningEvidence(
  plan: ConsentProvisioningPreview,
  observedAt: string,
): ProvisioningEvidence {
  if (!validUtc(observedAt) || !plan || typeof plan !== 'object')
    throw new TypeError('Invalid provisioning evidence input.');
  let expected: ConsentProvisioningPreview;
  try {
    expected = buildConsentProvisioningPlan(
      plan.directories.map((row) => ({
        role: row.role,
        exists: row.exists,
        reason: row.reason,
      })),
    );
  } catch {
    throw new TypeError('Invalid provisioning evidence input.');
  }
  if (JSON.stringify(plan) !== JSON.stringify(expected))
    throw new TypeError('Invalid provisioning evidence input.');
  const raw = {
    schemaVersion: 1 as const,
    observedAt,
    ready: plan.ready,
    applied: false as const,
    policy: 'owner-system-administrators-protected-v1' as const,
    directories: plan.directories.map((row) => ({
      role: row.role,
      exists: row.exists,
      reason: row.reason,
      action: row.action,
    })),
  };
  return { ...raw, sha256: createHash('sha256').update(JSON.stringify(raw)).digest('hex') };
}

/** Read-only, redacted capture. Never stores or uploads the evidence itself. */
export async function captureReadOnlyProvisioningEvidence(
  root: string,
  clock: () => string = () => new Date().toISOString(),
): Promise<ProvisioningEvidence> {
  const plan = await previewConsentRootProvisioning(root);
  return summarizeProvisioningEvidence(plan, clock());
}
