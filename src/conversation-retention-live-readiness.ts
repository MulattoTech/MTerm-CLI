// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-live-readiness (OpenAI / GPT-6; self-reported)
import { createHash } from 'node:crypto';

export const LIVE_CAPTURE_REQUIREMENTS = [
  'authenticated-owner-consent',
  'trusted-browser-origin',
  'native-caller-identity',
  'pinned-storage-root',
  'private-acl-attestation',
  'user-visible-stop-opt-out',
  'end-to-end-live-recovery',
] as const;

export type LiveCaptureRequirement = (typeof LIVE_CAPTURE_REQUIREMENTS)[number];
export interface ReadinessObservation {
  requirement: LiveCaptureRequirement;
  evidenceDigest: string;
  observedAt: string;
  verifiedBy: 'offline-fixture' | 'human-review';
}
export interface ReadinessFinding {
  requirement: LiveCaptureRequirement;
  status: 'missing' | 'review-only';
  evidenceDigest: string | null;
}
export interface LiveCaptureReadinessReport {
  schemaVersion: 1;
  assessment: 'not-authorized';
  readyForLiveCapture: false;
  captureEnabled: false;
  canMutatePermissions: false;
  findings: ReadinessFinding[];
  reportDigest: string;
}

function validTime(value: unknown): boolean {
  return (
    typeof value === 'string' &&
    value.length === 24 &&
    value.endsWith('Z') &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString() === value
  );
}

/**
 * Evidence inventory only. It cannot attest to an OS caller, consent gesture,
 * or browser extension, and therefore never grants activation.
 */
export function assessLiveCaptureReadiness(
  observations: readonly ReadinessObservation[],
): LiveCaptureReadinessReport {
  if (!Array.isArray(observations) || observations.length > LIVE_CAPTURE_REQUIREMENTS.length) {
    throw new TypeError('Invalid readiness observations.');
  }
  const byRequirement = new Map<LiveCaptureRequirement, ReadinessObservation>();
  for (const observation of observations) {
    if (
      !observation ||
      !LIVE_CAPTURE_REQUIREMENTS.includes(observation.requirement) ||
      byRequirement.has(observation.requirement) ||
      !/^[a-f0-9]{64}$/.test(observation.evidenceDigest) ||
      !validTime(observation.observedAt) ||
      (observation.verifiedBy !== 'offline-fixture' && observation.verifiedBy !== 'human-review')
    ) {
      throw new Error('Untrusted or duplicate readiness observation.');
    }
    byRequirement.set(observation.requirement, observation);
  }
  const findings: ReadinessFinding[] = LIVE_CAPTURE_REQUIREMENTS.map((requirement) => ({
    requirement,
    status: byRequirement.has(requirement) ? 'review-only' : 'missing',
    evidenceDigest: byRequirement.get(requirement)?.evidenceDigest ?? null,
  }));
  const report = {
    schemaVersion: 1 as const,
    assessment: 'not-authorized' as const,
    readyForLiveCapture: false as const,
    captureEnabled: false as const,
    canMutatePermissions: false as const,
    findings,
  };
  return {
    ...report,
    reportDigest: createHash('sha256').update(JSON.stringify(report)).digest('hex'),
  };
}
