// SPDX-License-Identifier: MIT
// Read-only consistency review of already admitted historical metadata and evidence bytes.
import { createHash } from 'node:crypto';
import { verifyCheckpoint } from './checkpoint-format.js';
import { verifyReceipt } from './audit-receipt.js';
import type { TaskCheckpointV1 } from './checkpoint-format.js';
import type { AuditReceiptV1 } from './audit-receipt.js';

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const REVISION = /^[0-9a-f]{40}$/;
const HASH = /^[0-9a-f]{64}$/;
const KEYS = [
  'ownerId',
  'projectId',
  'clientId',
  'workspaceId',
  'taskId',
  'receiptId',
  'operationId',
  'sessionId',
  'sourceRevision',
  'contractSha256',
] as const;
const MAX_EVIDENCE_BYTES = 1048576;

export interface ObservationReview {
  state: 'consistent_observation' | 'needs_reconciliation' | 'conflicting_observation';
  checkpointStatus: TaskCheckpointV1['status'];
  receiptOutcome: AuditReceiptV1['outcome'];
  reasons: string[];
  manualReviewRequired: true;
  accepted: false;
}
function invalid(): never {
  throw new Error('INVALID_OBSERVATION_REVIEW');
}
function fields(input: unknown, keys: readonly string[]): Record<string, unknown> {
  if (
    input === null ||
    typeof input !== 'object' ||
    (Object.getPrototypeOf(input) !== Object.prototype && Object.getPrototypeOf(input) !== null)
  )
    return invalid();
  const own = Reflect.ownKeys(input);
  if (own.length !== keys.length || own.some((k) => typeof k !== 'string' || !keys.includes(k)))
    return invalid();
  const result: Record<string, unknown> = Object.create(null);
  for (const key of keys) {
    const d = Object.getOwnPropertyDescriptor(input, key);
    if (!d || !d.enumerable || !('value' in d)) return invalid();
    result[key] = d.value;
  }
  return result;
}
function field(v: unknown, n: number, pattern: RegExp): string {
  if (typeof v !== 'string' || v.length !== n || !pattern.test(v)) return invalid();
  return v;
}
function encoded(input: unknown): { json: string; sha256: string } {
  const d = fields(input, ['json', 'sha256']);
  if (typeof d.json !== 'string') return invalid();
  return { json: d.json, sha256: field(d.sha256, 64, HASH) };
}

/**
 * Compare explicit historical observations; caller must independently authenticate
 * scope, admit evidence and establish the operation-to-task association. The
 * checkpoint codec itself does not bind tenant or operation ID. The receipt
 * contract digest is not proof that any acceptance criterion has passed.
 * No process inspection, cancellation, restoration, retry, execution, or
 * authorization decision is performed. Matching bytes and labels cannot prove
 * actual completion, cleanup, safe replay, or independent reviewer approval.
 */
export function reviewOperationObservation(input: unknown): ObservationReview {
  const d = fields(input, ['expected', 'checkpoint', 'receipt', 'evidenceBytes']);
  const e = fields(d.expected, KEYS);
  const id = (key: string) => field(e[key], 36, ID);
  const revision = field(e.sourceRevision, 40, REVISION);
  const contractSha256 = field(e.contractSha256, 64, HASH);
  const c = encoded(d.checkpoint),
    a = encoded(d.receipt);
  const checkpoint = verifyCheckpoint(c.json, c.sha256, {
    workspaceId: id('workspaceId'),
    taskId: id('taskId'),
    sourceRevision: revision,
  });
  const receipt = verifyReceipt(a.json, a.sha256, {
    ownerId: id('ownerId'),
    projectId: id('projectId'),
    clientId: id('clientId'),
    workspaceId: id('workspaceId'),
    receiptId: id('receiptId'),
  });
  if (
    receipt.operationId !== id('operationId') ||
    receipt.sessionId !== id('sessionId') ||
    receipt.sourceRevision !== revision ||
    receipt.contractSha256 !== contractSha256
  )
    throw new Error('OBSERVATION_SCOPE_MISMATCH');
  const bytes = d.evidenceBytes;
  if (bytes !== null && (!(bytes instanceof Uint8Array) || bytes.byteLength > MAX_EVIDENCE_BYTES))
    return invalid();
  const reasons: string[] = [];
  let conflict = false;
  const outcome = receipt.outcome;
  const status = checkpoint.status;
  const terminal =
    status === 'completed_observed' || status === 'failed_observed' || status === 'cancelled_observed';
  const expectedStatus =
    outcome === 'observed_success'
      ? 'completed_observed'
      : outcome === 'observed_failure'
        ? 'failed_observed'
        : outcome === 'observed_cancelled'
          ? 'cancelled_observed'
          : null;
  if (outcome === 'unknown') reasons.push('receipt_outcome_unknown');
  if (outcome === 'observed_denied') reasons.push('receipt_denied');
  if (!terminal) reasons.push('checkpoint_nonterminal');
  if (terminal && outcome !== 'unknown' && status !== expectedStatus) {
    reasons.push('terminal_status_conflict');
    conflict = true;
  }
  if (receipt.observedAt > checkpoint.recordedAt) reasons.push('receipt_newer_than_checkpoint');
  if (receipt.evidenceId === null || receipt.evidenceSha256 === null)
    reasons.push('receipt_evidence_missing');
  else {
    const reference = checkpoint.evidence.find((item) => item.id === receipt.evidenceId);
    if (!reference) reasons.push('checkpoint_evidence_missing');
    else if (reference.sha256 !== receipt.evidenceSha256) {
      reasons.push('evidence_reference_conflict');
      conflict = true;
    }
    if (bytes === null) reasons.push('evidence_bytes_missing');
    else if (createHash('sha256').update(bytes).digest('hex') !== receipt.evidenceSha256) {
      reasons.push('evidence_bytes_mismatch');
      conflict = true;
    }
  }
  return {
    state: conflict
      ? 'conflicting_observation'
      : reasons.length
        ? 'needs_reconciliation'
        : 'consistent_observation',
    checkpointStatus: status,
    receiptOutcome: outcome,
    reasons,
    manualReviewRequired: true,
    accepted: false,
  };
}
