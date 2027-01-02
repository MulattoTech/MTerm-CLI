// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-launch-context (OpenAI / GPT-6; self-reported)

export type LaunchContextReview = {
  status: 'missing' | 'mismatch' | 'candidate-review-only';
  browserOriginAuthenticated: false;
  osCallerAuthenticated: false;
  permitsRecording: false;
  permitsAclMutation: false;
};

/** Observations must be supplied by a future trusted browser/OS implementation, not protocol JSON. */
export interface LaunchContextProbes {
  observeBrowserExtensionId(): Promise<string | null>;
  observeNativeCallerFingerprint(): Promise<string | null>;
}

const EXTENSION_ID = /^[a-p]{32}$/;
const FINGERPRINT = /^[a-f0-9]{64}$/;
const report = (status: LaunchContextReview['status']): LaunchContextReview => ({
  status,
  browserOriginAuthenticated: false,
  osCallerAuthenticated: false,
  permitsRecording: false,
  permitsAclMutation: false,
});

/**
 * One-shot, side-effect-free boundary contract. Even agreement of probe strings
 * cannot attest that the probes are genuinely implemented against OS/browser APIs.
 * Never feed this result into NativeHostSession.enableRecording().
 */
export class LaunchContextInspector {
  private used = false;

  constructor(private readonly probes: LaunchContextProbes) {
    if (
      !probes ||
      typeof probes.observeBrowserExtensionId !== 'function' ||
      typeof probes.observeNativeCallerFingerprint !== 'function'
    ) {
      throw new TypeError('Both launch-context probes are required.');
    }
  }

  async inspect(input: unknown): Promise<LaunchContextReview> {
    if (this.used) return report('missing');
    this.used = true;
    if (!input || typeof input !== 'object' || Array.isArray(input)) return report('missing');
    const claims = input as Record<string, unknown>;
    if (
      Object.keys(claims).length !== 2 ||
      !EXTENSION_ID.test(String(claims.extensionId ?? '')) ||
      !FINGERPRINT.test(String(claims.nativeCallerFingerprint ?? ''))
    )
      return report('missing');
    try {
      const [extensionId, fingerprint] = await Promise.all([
        this.probes.observeBrowserExtensionId(),
        this.probes.observeNativeCallerFingerprint(),
      ]);
      if (!EXTENSION_ID.test(extensionId ?? '') || !FINGERPRINT.test(fingerprint ?? ''))
        return report('missing');
      if (extensionId !== claims.extensionId || fingerprint !== claims.nativeCallerFingerprint)
        return report('mismatch');
      return report('candidate-review-only');
    } catch {
      return report('missing');
    }
  }
}
