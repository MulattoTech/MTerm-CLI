// SPDX-License-Identifier: MIT
// Original, local-only checkpoint metadata contract. No I/O or dispatch.
import { createHash } from 'node:crypto';

const MAX_BYTES = 16_384;
const MAX_EVIDENCE = 64;
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const REVISION = /^[0-9a-f]{40}$/;
const DIGEST = /^[0-9a-f]{64}$/;
const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

const STATUSES = [
  'not_started',
  'in_progress',
  'needs_reconciliation',
  'completed_observed',
  'failed_observed',
  'cancelled_observed',
] as const;
type ObservedStatus = (typeof STATUSES)[number];

export interface CheckpointScope {
  workspaceId: string;
  taskId: string;
  sourceRevision: string;
}

export interface CheckpointEvidence {
  id: string;
  sha256: string;
}

export interface TaskCheckpointV1 extends CheckpointScope {
  schemaVersion: 1;
  recordedAt: string;
  status: ObservedStatus;
  evidence: CheckpointEvidence[];
}

export interface EncodedCheckpoint {
  json: string;
  sha256: string;
}

// Do not echo rejected data; it may have been supplied inadvertently.
function invalid(): never {
  throw new Error('INVALID_CHECKPOINT');
}

function objectFields(input: unknown, keys: readonly string[]): Record<string, unknown> {
  if (
    input === null ||
    typeof input !== 'object' ||
    (Object.getPrototypeOf(input) !== Object.prototype && Object.getPrototypeOf(input) !== null)
  ) {
    return invalid();
  }
  const own = Reflect.ownKeys(input);
  if (own.length !== keys.length || own.some((key) => typeof key !== 'string' || !keys.includes(key))) {
    return invalid();
  }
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

function scopeFields(input: Record<string, unknown>): CheckpointScope {
  return {
    workspaceId: field(input.workspaceId, 36, ID),
    taskId: field(input.taskId, 36, ID),
    sourceRevision: field(input.sourceRevision, 40, REVISION),
  };
}

function validate(input: unknown): TaskCheckpointV1 {
  const value = objectFields(input, [
    'schemaVersion',
    'workspaceId',
    'taskId',
    'sourceRevision',
    'recordedAt',
    'status',
    'evidence',
  ]);
  if (value.schemaVersion !== 1) return invalid();
  const scope = scopeFields(value);
  const recordedAt = field(value.recordedAt, 24, ISO_UTC);
  const time = new Date(recordedAt);
  if (!Number.isFinite(time.getTime()) || time.toISOString() !== recordedAt) return invalid();
  if (!STATUSES.some((status) => status === value.status)) return invalid();
  const status = value.status as ObservedStatus;
  const entries: unknown = value.evidence;
  if (!Array.isArray(entries) || entries.length > MAX_EVIDENCE) return invalid();
  if (Reflect.ownKeys(entries).length !== entries.length + 1) return invalid();
  const ids = new Set<string>();
  const evidence: CheckpointEvidence[] = [];
  for (let i = 0; i < entries.length; i += 1) {
    const descriptor = Object.getOwnPropertyDescriptor(entries, String(i));
    if (!descriptor || !descriptor.enumerable || !('value' in descriptor)) return invalid();
    const item = objectFields(descriptor.value, ['id', 'sha256']);
    const id = field(item.id, 36, ID);
    if (ids.has(id)) return invalid();
    ids.add(id);
    evidence.push({ id, sha256: field(item.sha256, 64, DIGEST) });
  }
  if (status === 'completed_observed' && evidence.length === 0) return invalid();
  return { schemaVersion: 1, ...scope, recordedAt, status, evidence };
}

function sha256(json: string): string {
  return createHash('sha256').update(json, 'utf8').digest('hex');
}

/** Encode a metadata record, with a stable field order and exact UTF-8 digest. */
export function encodeCheckpoint(input: unknown): EncodedCheckpoint {
  const json = JSON.stringify(validate(input));
  if (Buffer.byteLength(json, 'utf8') > MAX_BYTES) return invalid();
  return { json, sha256: sha256(json) };
}

/**
 * Verify against an independently retained digest and expected current scope.
 * A valid record is an observation, not proof of authorization or completion.
 * This function never restores, retries, dispatches or executes any operation.
 */
export function verifyCheckpoint(
  json: string,
  expectedSha256: string,
  expectedScope: CheckpointScope,
): TaskCheckpointV1 {
  if (typeof json !== 'string' || Buffer.byteLength(json, 'utf8') > MAX_BYTES) return invalid();
  const digest = field(expectedSha256, 64, DIGEST);
  if (sha256(json) !== digest) throw new Error('CHECKPOINT_INTEGRITY_MISMATCH');
  const scope = scopeFields(objectFields(expectedScope, ['workspaceId', 'taskId', 'sourceRevision']));
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return invalid();
  }
  const record = validate(parsed);
  if (JSON.stringify(record) !== json) return invalid();
  if (
    record.workspaceId !== scope.workspaceId ||
    record.taskId !== scope.taskId ||
    record.sourceRevision !== scope.sourceRevision
  ) {
    throw new Error('CHECKPOINT_SCOPE_MISMATCH');
  }
  return record;
}
