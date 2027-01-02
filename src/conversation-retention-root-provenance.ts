// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-root-provenance (OpenAI / GPT-6; self-reported)

/** Pure comparison of untrusted claims. It does not establish their provenance. */
type RootClaims = {
  configuredRootFingerprint: string;
  heldRootFingerprint: string;
  expectedCallerSid: string;
  observedCallerSid: string;
  observedAtUtcMs: number;
};

export type RootProvenanceAssessment =
  | { status: 'no-go'; authorizesMutation: false }
  | {
      status: 'no-go' | 'claims-match-review-only';
      rootClaimMatches: boolean;
      callerClaimMatches: boolean;
      trustedRootProven: false;
      authorizesMutation: false;
    };

const fingerprint = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const sid = (value: unknown): value is string =>
  typeof value === 'string' && /^S-1-(?:[0-9]+-){1,14}[0-9]+$/.test(value) && value.length <= 184;

export function assessRootProvenanceClaims(claims: unknown, nowUtcMs: number): RootProvenanceAssessment {
  const noGo = (): RootProvenanceAssessment => ({ status: 'no-go', authorizesMutation: false });
  if (!Number.isSafeInteger(nowUtcMs) || !claims || typeof claims !== 'object' || Array.isArray(claims)) {
    return noGo();
  }
  const record = claims as Record<string, unknown>;
  const keys = [
    'configuredRootFingerprint',
    'heldRootFingerprint',
    'expectedCallerSid',
    'observedCallerSid',
    'observedAtUtcMs',
  ];
  if (
    Object.keys(record).length !== keys.length ||
    keys.some((key) => !Object.prototype.hasOwnProperty.call(record, key)) ||
    !fingerprint(record.configuredRootFingerprint) ||
    !fingerprint(record.heldRootFingerprint) ||
    !sid(record.expectedCallerSid) ||
    !sid(record.observedCallerSid) ||
    !Number.isSafeInteger(record.observedAtUtcMs) ||
    (record.observedAtUtcMs as number) > nowUtcMs ||
    nowUtcMs - (record.observedAtUtcMs as number) > 60_000
  ) {
    return noGo();
  }
  const parsed = record as RootClaims;
  const rootClaimMatches = parsed.configuredRootFingerprint === parsed.heldRootFingerprint;
  const callerClaimMatches = parsed.expectedCallerSid === parsed.observedCallerSid;
  return {
    status: rootClaimMatches && callerClaimMatches ? 'claims-match-review-only' : 'no-go',
    rootClaimMatches,
    callerClaimMatches,
    trustedRootProven: false,
    authorizesMutation: false,
  };
}
