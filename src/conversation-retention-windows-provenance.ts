// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-windows-provenance (OpenAI / GPT-6; self-reported)

export interface WindowsProvenanceObservation {
  transport: 'stdio' | 'owned-named-pipe';
  processSnapshot: {
    parentPid: number;
    parentImagePath: string;
    queriedWithLimitedRights: boolean;
  } | null;
  namedPipeClientPid: number | null;
}

export interface WindowsProvenanceReview {
  status: 'invalid' | 'insufficient' | 'candidate-review-only';
  processAuthenticated: false;
  permitsRecording: false;
  permitsAclMutation: false;
  reason:
    'malformed' | 'no-process-evidence' | 'stdio-not-named-pipe' | 'snapshot-only' | 'pipe-candidate-only';
}

const deny = (
  status: WindowsProvenanceReview['status'],
  reason: WindowsProvenanceReview['reason'],
): WindowsProvenanceReview => ({
  status,
  processAuthenticated: false,
  permitsRecording: false,
  permitsAclMutation: false,
  reason,
});

/**
 * Offline feasibility assessment, NOT an OS API adapter. Toolhelp parent PID and
 * process-image paths are snapshot observations. GetNamedPipeClientProcessId is
 * usable only on a CreateNamedPipe-owned named pipe handle, never generic stdio.
 */
export function reviewWindowsProvenance(input: unknown): WindowsProvenanceReview {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return deny('invalid', 'malformed');
  const record = input as Record<string, unknown>;
  if (
    Object.keys(record).length !== 3 ||
    (record.transport !== 'stdio' && record.transport !== 'owned-named-pipe') ||
    (record.namedPipeClientPid !== null &&
      (!Number.isSafeInteger(record.namedPipeClientPid) || (record.namedPipeClientPid as number) <= 0))
  )
    return deny('invalid', 'malformed');

  const snapshot = record.processSnapshot;
  if (snapshot !== null) {
    if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot))
      return deny('invalid', 'malformed');
    const process = snapshot as Record<string, unknown>;
    if (
      Object.keys(process).length !== 3 ||
      !Number.isSafeInteger(process.parentPid) ||
      (process.parentPid as number) <= 0 ||
      typeof process.parentImagePath !== 'string' ||
      process.parentImagePath.length < 5 ||
      process.parentImagePath.length > 1024 ||
      !/^[A-Za-z]:\\[^\x00-\x1f]+\.exe$/i.test(process.parentImagePath) ||
      process.queriedWithLimitedRights !== true
    )
      return deny('invalid', 'malformed');
  }

  if (record.transport === 'stdio') {
    if (record.namedPipeClientPid !== null) return deny('invalid', 'stdio-not-named-pipe');
    return snapshot === null
      ? deny('insufficient', 'no-process-evidence')
      : deny('candidate-review-only', 'snapshot-only');
  }
  if (record.namedPipeClientPid === null || snapshot === null)
    return deny('insufficient', 'no-process-evidence');
  return deny('candidate-review-only', 'pipe-candidate-only');
}
