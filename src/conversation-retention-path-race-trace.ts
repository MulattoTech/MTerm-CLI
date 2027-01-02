// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-path-race-trace (OpenAI / GPT-6; self-reported)

/** Synthetic race trace analysis only. Not an executable security gate. */
export type PathObservation = { object: string; reparse: boolean };
export type PathRaceTrace = {
  checked: PathObservation;
  beforeOpen: PathObservation;
  opened: { object: string };
  afterOpen: PathObservation;
};
export type PathRaceAssessment =
  | { valid: false; authorizesMutation: false }
  | {
      valid: true;
      checkedReparse: boolean;
      endpointSnapshotsMatch: boolean;
      handleResolvedToCheckedObject: boolean;
      raceObserved: boolean;
      pathContinuityProven: false;
      authorizesMutation: false;
    };

function observation(value: unknown): value is PathObservation {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.object === 'string' &&
    candidate.object.length > 0 &&
    candidate.object.length <= 256 &&
    typeof candidate.reparse === 'boolean'
  );
}

export function assessReadOnlyPathRaceTrace(trace: unknown): PathRaceAssessment {
  if (!trace || typeof trace !== 'object') return { valid: false, authorizesMutation: false };
  const candidate = trace as Record<string, unknown>;
  if (
    !observation(candidate.checked) ||
    !observation(candidate.beforeOpen) ||
    !observation(candidate.afterOpen) ||
    !candidate.opened ||
    typeof candidate.opened !== 'object' ||
    typeof (candidate.opened as Record<string, unknown>).object !== 'string' ||
    (candidate.opened as { object: string }).object.length === 0 ||
    (candidate.opened as { object: string }).object.length > 256
  ) {
    return { valid: false, authorizesMutation: false };
  }

  const { checked, beforeOpen, afterOpen } = candidate as PathRaceTrace;
  const opened = candidate.opened as { object: string };
  const endpointSnapshotsMatch = checked.object === afterOpen.object && checked.reparse === afterOpen.reparse;
  const handleResolvedToCheckedObject = checked.object === opened.object;
  const raceObserved =
    checked.object !== beforeOpen.object ||
    checked.reparse !== beforeOpen.reparse ||
    beforeOpen.object !== afterOpen.object ||
    beforeOpen.reparse !== afterOpen.reparse ||
    !handleResolvedToCheckedObject;
  return {
    valid: true,
    checkedReparse: checked.reparse,
    endpointSnapshotsMatch,
    handleResolvedToCheckedObject,
    raceObserved,
    // A finite set of observations cannot prove absence of intervening substitutions.
    pathContinuityProven: false,
    authorizesMutation: false,
  };
}
