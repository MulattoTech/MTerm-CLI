// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-provisioning-preview (OpenAI / GPT-6; self-reported)
import { lstat } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';
import { inspectWindowsConsentAcl, type AclAdmission } from './conversation-retention-acl-admission.js';

type Role = 'root' | 'authority' | 'gaps';
type Reason = AclAdmission['reason'];
type Action =
  | 'none'
  | 'create_then_review'
  | 'review_inheritance'
  | 'restrict_trustees'
  | 'review_owner'
  | 'manual_inspection';
type Observation = { role: Role; exists: boolean; reason: Reason };
type PlannedDirectory = Observation & { action: Action };
export type ConsentProvisioningPreview = {
  ready: boolean;
  expectedTrustees: readonly ['CURRENT_OWNER', 'SYSTEM', 'ADMINISTRATORS'];
  requiredInheritance: 'protected';
  directories: PlannedDirectory[];
  applied: false;
};

const ROLES: Role[] = ['root', 'authority', 'gaps'];
const REASONS = new Set<Reason>([
  'approved',
  'inspection_unavailable',
  'identity_mismatch',
  'unprotected_acl',
  'untrusted_access',
]);

/** Pure advisory mapping; deliberately no commands, filesystem writes or ACL mutation. */
export function buildConsentProvisioningPlan(observations: unknown): ConsentProvisioningPreview {
  if (
    !Array.isArray(observations) ||
    observations.length !== ROLES.length ||
    observations.some(
      (entry, index) =>
        !entry ||
        typeof entry !== 'object' ||
        Object.keys(entry).sort().join(',') !== 'exists,reason,role' ||
        entry.role !== ROLES[index] ||
        typeof entry.exists !== 'boolean' ||
        !REASONS.has(entry.reason),
    )
  )
    throw new TypeError('Invalid consent provisioning observations.');

  const directories: PlannedDirectory[] = (observations as Observation[]).map((entry) => {
    let action: Action;
    if (!entry.exists) action = 'create_then_review';
    else if (entry.reason === 'approved') action = 'none';
    else if (entry.reason === 'unprotected_acl') action = 'review_inheritance';
    else if (entry.reason === 'untrusted_access') action = 'restrict_trustees';
    else if (entry.reason === 'identity_mismatch') action = 'review_owner';
    else action = 'manual_inspection';
    return { ...entry, action };
  });
  return {
    ready: directories.every((d) => d.action === 'none'),
    expectedTrustees: ['CURRENT_OWNER', 'SYSTEM', 'ADMINISTRATORS'],
    requiredInheritance: 'protected',
    directories,
    applied: false,
  };
}

/** Read-only preview of the three fixed local roots. No provisioning is attempted. */
export async function previewConsentRootProvisioning(root: string): Promise<ConsentProvisioningPreview> {
  if (typeof root !== 'string' || !isAbsolute(root) || !root.trim())
    throw new TypeError('An absolute local root is required.');
  const base = resolve(root);
  const paths = [base, join(base, 'coverage-authority'), join(base, 'coverage-gaps')];
  const observations: Observation[] = [];
  for (const [index, path] of paths.entries()) {
    const role = ROLES[index]!;
    const stat = await lstat(path).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return undefined;
      throw error;
    });
    if (!stat) {
      observations.push({ role, exists: false, reason: 'inspection_unavailable' });
      continue;
    }
    if (!stat.isDirectory() || stat.isSymbolicLink()) {
      observations.push({ role, exists: true, reason: 'inspection_unavailable' });
      continue;
    }
    const assessment = await inspectWindowsConsentAcl(path);
    observations.push({ role, exists: true, reason: assessment.reason });
  }
  return buildConsentProvisioningPlan(observations);
}
