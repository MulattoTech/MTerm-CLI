// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-origin-evidence (OpenAI / GPT-6; self-reported)
import { createHash } from 'node:crypto';

export type OriginEvidenceStatus = 'missing' | 'malformed' | 'mismatch' | 'candidate-only';
export interface OriginEvidenceInput {
  browser: {
    claimedExtensionId: string | null;
    observedTransportExtensionId: string | null;
  };
  native: {
    claimedCallerFingerprint: string | null;
    observedOsCallerFingerprint: string | null;
  };
}
export interface OriginEvidenceResult {
  schemaVersion: 1;
  browserOrigin: OriginEvidenceStatus;
  nativeCaller: OriginEvidenceStatus;
  authenticated: false;
  permitsCapture: false;
  permitsAclMutation: false;
  reviewDigest: string;
}

function classify(claimed: unknown, observed: unknown, pattern: RegExp): OriginEvidenceStatus {
  if (claimed === null || observed === null) return 'missing';
  if (
    typeof claimed !== 'string' ||
    typeof observed !== 'string' ||
    !pattern.test(claimed) ||
    !pattern.test(observed)
  )
    return 'malformed';
  return claimed === observed ? 'candidate-only' : 'mismatch';
}

/**
 * Compares claimed and independently described observations for review.
 * Input cannot prove the observation was actually made by a trusted OS/browser API.
 * Therefore even a match is never authorization.
 */
export function reviewOriginEvidence(input: OriginEvidenceInput): OriginEvidenceResult {
  if (
    !input ||
    typeof input !== 'object' ||
    !input.browser ||
    typeof input.browser !== 'object' ||
    !input.native ||
    typeof input.native !== 'object'
  ) {
    throw new TypeError('Both browser and native evidence channels are required.');
  }
  const browserOrigin = classify(
    input.browser.claimedExtensionId,
    input.browser.observedTransportExtensionId,
    /^[a-p]{32}$/,
  );
  const nativeCaller = classify(
    input.native.claimedCallerFingerprint,
    input.native.observedOsCallerFingerprint,
    /^[a-f0-9]{64}$/,
  );
  const report = {
    schemaVersion: 1 as const,
    browserOrigin,
    nativeCaller,
    authenticated: false as const,
    permitsCapture: false as const,
    permitsAclMutation: false as const,
  };
  return {
    ...report,
    reviewDigest: createHash('sha256').update(JSON.stringify(report)).digest('hex'),
  };
}
