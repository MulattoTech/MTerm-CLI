// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-provisioning-decision (OpenAI / GPT-6; self-reported)

const REQUIRED = [
  'ownerProvenanceVerified',
  'targetIdentityPinned',
  'preflightAccepted',
  'rollbackVerified',
  'recoveryVerified',
  'exclusiveLeaseHeld',
  'pathIntegrityVerified',
] as const;
const KEYS = [...REQUIRED, 'schemaVersion', 'checkedAt', 'evidenceSha256'].sort().join(',');
const invalid = () => ({
  readyForIndependentReview: false,
  applyAuthorized: false as const,
  blockers: ['invalid_evidence'],
});
export type ProvisioningDecision = {
  readyForIndependentReview: boolean;
  applyAuthorized: false;
  blockers: string[];
};

function utc(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString() === value
  );
}

/**
 * Source-only advisory preflight contract. Even a fully positive synthetic
 * record is NOT an authenticated operation and never returns write authority.
 */
export function assessSecureProvisioningDecision(input: unknown, now: string): ProvisioningDecision {
  if (!utc(now) || !input || typeof input !== 'object' || Array.isArray(input)) return invalid();
  const record = input as Record<string, unknown>;
  if (
    Object.keys(record).sort().join(',') !== KEYS ||
    record.schemaVersion !== 1 ||
    !utc(record.checkedAt) ||
    typeof record.evidenceSha256 !== 'string' ||
    !/^[0-9a-f]{64}$/.test(record.evidenceSha256) ||
    REQUIRED.some((key) => typeof record[key] !== 'boolean')
  )
    return invalid();

  const age = Date.parse(now) - Date.parse(record.checkedAt);
  if (age < 0 || age > 5 * 60 * 1000)
    return {
      readyForIndependentReview: false,
      applyAuthorized: false,
      blockers: ['stale_or_future_evidence'],
    };
  const blockers = REQUIRED.filter((key) => record[key] !== true);
  return {
    readyForIndependentReview: blockers.length === 0,
    applyAuthorized: false,
    blockers,
  };
}
