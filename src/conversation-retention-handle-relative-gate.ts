// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-handle-relative-gate (OpenAI / GPT-6; self-reported)

/** A non-executable checklist. Caller-provided claims are never attestations. */
export const HANDLE_RELATIVE_GATES = [
  'rootHandlePinned',
  'componentRelativeOpen',
  'reparseChainHeld',
  'nativeFileIdInfoCompared',
  'trustedCallerProvenance',
  'denialAndRaceTestsReviewed',
  'rollbackAndFailureAtomicityReviewed',
] as const;

export type HandleRelativeGate = (typeof HANDLE_RELATIVE_GATES)[number];
export type HandleRelativeReview = {
  status: 'no-go' | 'requires-independent-review';
  missing: HandleRelativeGate[];
  nativeBoundaryVerified: false;
  authorizesMutation: false;
};

export function reviewHandleRelativeProof(claims: unknown): HandleRelativeReview {
  const noGo = (missing: HandleRelativeGate[]): HandleRelativeReview => ({
    status: 'no-go',
    missing,
    nativeBoundaryVerified: false,
    authorizesMutation: false,
  });
  if (!claims || typeof claims !== 'object' || Array.isArray(claims)) {
    return noGo([...HANDLE_RELATIVE_GATES]);
  }
  const record = claims as Record<string, unknown>;
  if (
    Object.keys(record).length !== HANDLE_RELATIVE_GATES.length ||
    Object.keys(record).some((key) => !HANDLE_RELATIVE_GATES.includes(key as HandleRelativeGate))
  ) {
    return noGo([...HANDLE_RELATIVE_GATES]);
  }
  const missing = HANDLE_RELATIVE_GATES.filter((key) => record[key] !== true);
  if (missing.length) return noGo(missing);
  return {
    status: 'requires-independent-review',
    missing: [],
    nativeBoundaryVerified: false,
    authorizesMutation: false,
  };
}
