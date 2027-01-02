// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-authorization-candidate (OpenAI / GPT-6; self-reported)

export interface CaptureCandidateClaims {
  extensionId: string;
  sessionId: string;
  ownerConsentNonce: string;
  observedAtMs: number;
}
export interface CaptureCandidateProbes {
  observeOrigin(): Promise<string | null>;
  observeOwnerConsent(): Promise<{ sessionId: string; nonce: string } | null>;
}
export type CaptureCandidateResult = Readonly<{
  status: 'missing' | 'mismatch' | 'expired' | 'candidate-review-only';
  ownerAuthenticated: false;
  browserOriginAuthenticated: false;
  recordingAuthorized: false;
  aclMutationAuthorized: false;
}>;

const EXT = /^[a-p]{32}$/;
const HEX = /^[a-f0-9]{64}$/;
const NONCE = /^[a-f0-9]{48}$/;
const result = (status: CaptureCandidateResult['status']): CaptureCandidateResult => ({
  status,
  ownerAuthenticated: false,
  browserOriginAuthenticated: false,
  recordingAuthorized: false,
  aclMutationAuthorized: false,
});

/**
 * Offline contract for independently implemented owner/browser probes.
 * The probe implementations themselves are NOT authenticated by this class;
 * matching claims never grant any authority or call a recording host.
 */
export class CaptureAuthorizationCandidateReview {
  private consumed = false;
  constructor(
    private readonly probes: CaptureCandidateProbes,
    private readonly clock: () => number = Date.now,
  ) {
    if (
      !probes ||
      typeof probes.observeOrigin !== 'function' ||
      typeof probes.observeOwnerConsent !== 'function'
    )
      throw new TypeError('Independent origin and consent probes are required.');
  }

  async inspect(input: unknown): Promise<CaptureCandidateResult> {
    if (this.consumed) return result('missing');
    this.consumed = true;
    if (!input || typeof input !== 'object' || Array.isArray(input)) return result('missing');
    const claims = input as Record<string, unknown>;
    if (
      Object.keys(claims).sort().join(',') !== 'extensionId,observedAtMs,ownerConsentNonce,sessionId' ||
      typeof claims.extensionId !== 'string' ||
      !EXT.test(claims.extensionId) ||
      typeof claims.sessionId !== 'string' ||
      !HEX.test(claims.sessionId) ||
      typeof claims.ownerConsentNonce !== 'string' ||
      !NONCE.test(claims.ownerConsentNonce) ||
      !Number.isSafeInteger(claims.observedAtMs)
    )
      return result('missing');
    const now = this.clock();
    if (
      !Number.isSafeInteger(now) ||
      (claims.observedAtMs as number) > now ||
      now - (claims.observedAtMs as number) > 500
    )
      return result('expired');
    try {
      const [origin, consent] = await Promise.all([
        this.probes.observeOrigin(),
        this.probes.observeOwnerConsent(),
      ]);
      if (
        !origin ||
        !consent ||
        !EXT.test(origin) ||
        typeof consent.sessionId !== 'string' ||
        !HEX.test(consent.sessionId) ||
        typeof consent.nonce !== 'string' ||
        !NONCE.test(consent.nonce)
      )
        return result('missing');
      if (
        origin !== claims.extensionId ||
        consent.sessionId !== claims.sessionId ||
        consent.nonce !== claims.ownerConsentNonce
      )
        return result('mismatch');
      return result('candidate-review-only');
    } catch {
      return result('missing');
    }
  }
}
