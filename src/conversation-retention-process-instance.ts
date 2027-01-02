// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-process-instance (OpenAI / GPT-6; self-reported)

export interface ProcessInstanceSnapshot {
  pid: number;
  /** Windows GetProcessTimes FILETIME represented as unsigned decimal string. */
  creationFiletime: string;
  imagePath: string;
  /** A per-observer marker, not a Win32 HANDLE or security capability. */
  observationHandle: string;
}

export interface ProcessInstanceReview {
  status: 'invalid' | 'changed' | 'candidate-review-only';
  processAuthenticated: false;
  permitsRecording: false;
  permitsAclMutation: false;
}

const deny = (status: ProcessInstanceReview['status']): ProcessInstanceReview => ({
  status,
  processAuthenticated: false,
  permitsRecording: false,
  permitsAclMutation: false,
});

function valid(value: unknown): value is ProcessInstanceSnapshot {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const item = value as Record<string, unknown>;
  return (
    Object.keys(item).length === 4 &&
    Number.isSafeInteger(item.pid) &&
    (item.pid as number) > 0 &&
    typeof item.creationFiletime === 'string' &&
    /^[1-9][0-9]{0,19}$/.test(item.creationFiletime) &&
    typeof item.imagePath === 'string' &&
    /^([A-Za-z]:\\)[^\x00-\x1f]{1,1020}\.exe$/i.test(item.imagePath) &&
    typeof item.observationHandle === 'string' &&
    /^[a-f0-9]{32}$/.test(item.observationHandle)
  );
}

/**
 * Tests stable process-instance observations, not the authenticity of the
 * observer or HANDLE. Both snapshots should originate from one held Win32
 * process HANDLE in a future native adapter. No approval is possible here.
 */
export function reviewProcessInstance(before: unknown, after: unknown): ProcessInstanceReview {
  if (!valid(before) || !valid(after)) return deny('invalid');
  if (
    before.pid !== after.pid ||
    before.creationFiletime !== after.creationFiletime ||
    before.imagePath.toLowerCase() !== after.imagePath.toLowerCase() ||
    before.observationHandle !== after.observationHandle
  )
    return deny('changed');
  return deny('candidate-review-only');
}
