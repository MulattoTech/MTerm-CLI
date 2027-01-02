// SPDX-License-Identifier: MIT
// Review-only compact metadata. No conversation access, execution, or authorization.
import { createHash } from 'node:crypto';
import { verifyCheckpoint } from './checkpoint-format.js';
import { verifyDecision } from './project-decision.js';
import type { TaskCheckpointV1 } from './checkpoint-format.js';
import type { ProjectDecisionV1 } from './project-decision.js';
import type { WorkspaceScope } from './workspace-record.js';

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const SHA = /^[0-9a-f]{64}$/;
const REVISION = /^[0-9a-f]{40}$/;
const UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const MAX_ITEMS = 32;
const MAX_BYTES = 32768;
const SCOPE = ['ownerId', 'projectId', 'clientId', 'workspaceId', 'repositoryId'] as const;
const CONTEXT = [...SCOPE, 'sourceRevision', 'stateSha256'] as const;
const STATUSES = [
  'not_started',
  'in_progress',
  'needs_reconciliation',
  'completed_observed',
  'failed_observed',
  'cancelled_observed',
] as const;
const BASES = ['observed', 'model_summary', 'hypothesis'] as const;
const DISPOSITIONS = ['proposed', 'recorded', 'superseded', 'unresolved'] as const;

export interface TaskbookContext extends WorkspaceScope {
  repositoryId: string;
  sourceRevision: string;
  stateSha256: string;
}
export interface TaskbookTask {
  taskId: string;
  checkpointId: string;
  checkpointSha256: string;
  observedStatus: TaskCheckpointV1['status'];
  recordedAt: string;
}
export interface TaskbookDecision {
  decisionId: string;
  decisionSha256: string;
  basis: ProjectDecisionV1['basis'];
  disposition: ProjectDecisionV1['disposition'];
  recordedAt: string;
}
export interface TaskbookV1 extends TaskbookContext {
  schemaVersion: 1;
  recordedAt: string;
  tasks: TaskbookTask[];
  decisions: TaskbookDecision[];
}
export interface TaskbookReview {
  taskbook: TaskbookV1;
  freshness: 'matching_observation' | 'stale';
  staleReasons: ('source_revision_changed' | 'state_digest_changed')[];
  manualReviewRequired: true;
}
function invalid(): never {
  throw new Error('INVALID_TASKBOOK');
}
function fields(input: unknown, keys: readonly string[]): Record<string, unknown> {
  if (
    input === null ||
    typeof input !== 'object' ||
    (Object.getPrototypeOf(input) !== Object.prototype && Object.getPrototypeOf(input) !== null)
  )
    return invalid();
  const own = Reflect.ownKeys(input);
  if (own.length !== keys.length || own.some((key) => typeof key !== 'string' || !keys.includes(key)))
    return invalid();
  const result: Record<string, unknown> = Object.create(null);
  for (const key of keys) {
    const descriptor = Object.getOwnPropertyDescriptor(input, key);
    if (!descriptor || !descriptor.enumerable || !('value' in descriptor)) return invalid();
    result[key] = descriptor.value;
  }
  return result;
}
function field(input: unknown, size: number, pattern: RegExp): string {
  if (typeof input !== 'string' || input.length !== size || !pattern.test(input)) return invalid();
  return input;
}
function id(value: unknown): string {
  return field(value, 36, ID);
}
function pin(value: unknown): string {
  return field(value, 64, SHA);
}
function timestamp(value: unknown): string {
  const s = field(value, 24, UTC);
  const d = new Date(s);
  if (!Number.isFinite(d.getTime()) || d.toISOString() !== s) return invalid();
  return s;
}
function context(data: Record<string, unknown>): TaskbookContext {
  return {
    ownerId: id(data.ownerId),
    projectId: id(data.projectId),
    clientId: id(data.clientId),
    workspaceId: id(data.workspaceId),
    repositoryId: id(data.repositoryId),
    sourceRevision: field(data.sourceRevision, 40, REVISION),
    stateSha256: pin(data.stateSha256),
  };
}
function items(value: unknown): unknown[] {
  if (!Array.isArray(value) || value.length > MAX_ITEMS || Reflect.ownKeys(value).length !== value.length + 1)
    return invalid();
  const result: unknown[] = [];
  for (let i = 0; i < value.length; i++) {
    const d = Object.getOwnPropertyDescriptor(value, String(i));
    if (!d || !d.enumerable || !('value' in d)) return invalid();
    result.push(d.value);
  }
  return result;
}
function unique<T>(list: T[], key: (value: T) => string): void {
  if (new Set(list.map(key)).size !== list.length) invalid();
}
function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
function validate(input: unknown): TaskbookV1 {
  const data = fields(input, ['schemaVersion', ...CONTEXT, 'recordedAt', 'tasks', 'decisions']);
  if (data.schemaVersion !== 1) return invalid();
  const c = context(data);
  const recordedAt = timestamp(data.recordedAt);
  const tasks = items(data.tasks).map((value): TaskbookTask => {
    const d = fields(value, ['taskId', 'checkpointId', 'checkpointSha256', 'observedStatus', 'recordedAt']);
    if (!STATUSES.some((s) => s === d.observedStatus)) return invalid();
    const at = timestamp(d.recordedAt);
    if (at > recordedAt) return invalid();
    return {
      taskId: id(d.taskId),
      checkpointId: id(d.checkpointId),
      checkpointSha256: pin(d.checkpointSha256),
      observedStatus: d.observedStatus as TaskbookTask['observedStatus'],
      recordedAt: at,
    };
  });
  const decisions = items(data.decisions).map((value): TaskbookDecision => {
    const d = fields(value, ['decisionId', 'decisionSha256', 'basis', 'disposition', 'recordedAt']);
    if (
      !BASES.some((s) => s === d.basis) ||
      !DISPOSITIONS.some((s) => s === d.disposition) ||
      (d.basis === 'hypothesis' && d.disposition === 'recorded')
    )
      return invalid();
    const at = timestamp(d.recordedAt);
    if (at > recordedAt) return invalid();
    return {
      decisionId: id(d.decisionId),
      decisionSha256: pin(d.decisionSha256),
      basis: d.basis as TaskbookDecision['basis'],
      disposition: d.disposition as TaskbookDecision['disposition'],
      recordedAt: at,
    };
  });
  unique(tasks, (t) => t.taskId);
  unique(tasks, (t) => t.checkpointId);
  unique(decisions, (d) => d.decisionId);
  tasks.sort((a, b) => compare(a.taskId, b.taskId));
  decisions.sort((a, b) => compare(a.decisionId, b.decisionId));
  return { schemaVersion: 1, ...c, recordedAt, tasks, decisions };
}
function digest(json: string): string {
  return createHash('sha256').update(json).digest('hex');
}
function encode(value: unknown): { json: string; sha256: string } {
  const json = JSON.stringify(validate(value));
  if (Buffer.byteLength(json, 'utf8') > MAX_BYTES) return invalid();
  return { json, sha256: digest(json) };
}
/**
 * The caller must already admit the supplied metadata, its tenant and repository
 * binding, and its exact digest pins. The checkpoint codec binds workspace/task/
 * revision, not the surrounding tenant or the external archive checkpoint ID.
 * No source contents are fetched; raw notes, prompts and evidence bytes are not
 * exported. An observation is not approval or proof of successful execution.
 */
export function buildTaskbook(input: unknown): { json: string; sha256: string } {
  const data = fields(input, [...CONTEXT, 'recordedAt', 'checkpoints', 'decisions']);
  const c = context(data);
  const recordedAt = timestamp(data.recordedAt);
  const tasks = items(data.checkpoints).map((value): TaskbookTask => {
    const d = fields(value, ['taskId', 'checkpointId', 'json', 'sha256']);
    const taskId = id(d.taskId),
      checkpointId = id(d.checkpointId),
      sha256 = pin(d.sha256);
    if (typeof d.json !== 'string') return invalid();
    const record = verifyCheckpoint(d.json, sha256, {
      workspaceId: c.workspaceId,
      taskId,
      sourceRevision: c.sourceRevision,
    });
    return {
      taskId,
      checkpointId,
      checkpointSha256: sha256,
      observedStatus: record.status,
      recordedAt: record.recordedAt,
    };
  });
  const decisions = items(data.decisions).map((value): TaskbookDecision => {
    const d = fields(value, ['decisionId', 'json', 'sha256']);
    const decisionId = id(d.decisionId),
      sha256 = pin(d.sha256);
    if (typeof d.json !== 'string') return invalid();
    const record = verifyDecision(d.json, sha256, {
      ownerId: c.ownerId,
      projectId: c.projectId,
      clientId: c.clientId,
      workspaceId: c.workspaceId,
      repositoryId: c.repositoryId,
      sourceRevision: c.sourceRevision,
      decisionId,
    });
    return {
      decisionId,
      decisionSha256: sha256,
      basis: record.basis,
      disposition: record.disposition,
      recordedAt: record.recordedAt,
    };
  });
  return encode({ schemaVersion: 1, ...c, recordedAt, tasks, decisions });
}
/**
 * Compare against explicitly supplied, independently observed current metadata.
 * Matching pins are not proof of freshness in the real environment. Even a
 * matching handoff is advisory and always requires manual review; no restoration,
 * instruction execution, permission change, or autonomous continuation.
 */
export function reviewTaskbook(
  json: string,
  expectedSha256: string,
  current: TaskbookContext,
): TaskbookReview {
  if (typeof json !== 'string' || Buffer.byteLength(json, 'utf8') > MAX_BYTES) return invalid();
  if (digest(json) !== pin(expectedSha256)) throw new Error('TASKBOOK_INTEGRITY_MISMATCH');
  const expected = context(fields(current, CONTEXT));
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return invalid();
  }
  const taskbook = validate(parsed);
  if (JSON.stringify(taskbook) !== json) return invalid();
  if (SCOPE.some((k) => taskbook[k] !== expected[k])) throw new Error('TASKBOOK_SCOPE_MISMATCH');
  const staleReasons: TaskbookReview['staleReasons'] = [];
  if (taskbook.sourceRevision !== expected.sourceRevision) staleReasons.push('source_revision_changed');
  if (taskbook.stateSha256 !== expected.stateSha256) staleReasons.push('state_digest_changed');
  return {
    taskbook,
    freshness: staleReasons.length ? 'stale' : 'matching_observation',
    staleReasons,
    manualReviewRequired: true,
  };
}

/**
 * Reconstruct the same compact handoff from explicitly admitted source records.
 * This checks summary-to-source consistency, not source authenticity, current
 * permissions, completeness or permission to resume any operation.
 */
export function verifyTaskbookSources(
  json: string,
  expectedSha256: string,
  current: TaskbookContext,
  admittedSource: unknown,
): TaskbookReview {
  const review = reviewTaskbook(json, expectedSha256, current);
  const rebuilt = buildTaskbook(admittedSource);
  if (rebuilt.json !== json || rebuilt.sha256 !== expectedSha256) {
    throw new Error('TASKBOOK_REFERENCE_MISMATCH');
  }
  return review;
}

export interface TaskbookReferenceChange {
  id: string;
  change: 'only_before' | 'only_after' | 'unchanged' | 'changed_reference' | 'conflicting_reference';
}
/** Offline report over two explicitly admitted, source-reconstructed snapshots.
 * Absence from a bounded snapshot is not proof of addition/deletion, and changed
 * reference labels do not establish progress, actual effects, or permission.
 */
export function compareTaskbookSnapshots(
  beforeInput: unknown,
  afterInput: unknown,
  current: TaskbookContext,
) {
  function review(input: unknown) {
    const d = fields(input, ['json', 'sha256', 'source']);
    if (typeof d.json !== 'string') return invalid();
    return verifyTaskbookSources(d.json, pin(d.sha256), current, d.source);
  }
  const before = review(beforeInput);
  const after = review(afterInput);
  const a = before.taskbook,
    b = after.taskbook;
  if (
    a.recordedAt > b.recordedAt ||
    (a.recordedAt === b.recordedAt && JSON.stringify(a) !== JSON.stringify(b))
  ) {
    throw new Error('TASKBOOK_OBSERVATION_ORDER');
  }
  function compareRows<T>(
    left: T[],
    right: T[],
    key: (item: T) => string,
    immutableId: (item: T) => string,
  ): TaskbookReferenceChange[] {
    const l = new Map(left.map((item) => [key(item), item]));
    const r = new Map(right.map((item) => [key(item), item]));
    // An immutable reference must remain associated with the same record key.
    // Each snapshot has unique keys and references; compare their associations
    // across snapshots as well as the rows for any individual key.
    const leftReferences = new Map(left.map((item) => [immutableId(item), key(item)]));
    const conflictingKeys = new Set<string>();
    for (const item of right) {
      const previousKey = leftReferences.get(immutableId(item));
      const currentKey = key(item);
      if (previousKey !== undefined && previousKey !== currentKey) {
        conflictingKeys.add(previousKey);
        conflictingKeys.add(currentKey);
      }
    }
    return [...new Set([...l.keys(), ...r.keys()])].sort(compare).map((id) => {
      const x = l.get(id),
        y = r.get(id);
      const change = conflictingKeys.has(id)
        ? 'conflicting_reference'
        : x === undefined
          ? 'only_after'
          : y === undefined
            ? 'only_before'
            : JSON.stringify(x) === JSON.stringify(y)
              ? 'unchanged'
              : immutableId(x) === immutableId(y)
                ? 'conflicting_reference'
                : 'changed_reference';
      return { id, change };
    });
  }
  return {
    coverage: 'partial_observations_only' as const,
    manualReviewRequired: true as const,
    beforeFreshness: before.freshness,
    beforeStaleReasons: before.staleReasons,
    afterFreshness: after.freshness,
    afterStaleReasons: after.staleReasons,
    sourceRevisionChanged: a.sourceRevision !== b.sourceRevision,
    stateDigestChanged: a.stateSha256 !== b.stateSha256,
    tasks: compareRows(
      a.tasks,
      b.tasks,
      (x) => x.taskId,
      (x) => x.checkpointId,
    ),
    decisions: compareRows(
      a.decisions,
      b.decisions,
      (x) => x.decisionId,
      (x) => x.decisionId,
    ),
  };
}
