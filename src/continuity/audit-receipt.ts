// SPDX-License-Identifier: MIT
// Retrospective audit metadata only. No tool invocation, replay, or permission decisions.
import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { WorkspaceScope } from './workspace-record.js';

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const REVISION = /^[0-9a-f]{40}$/;
const DIGEST = /^[0-9a-f]{64}$/;
const UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const MAX_BYTES = 4096;
const SCOPE = ['ownerId', 'projectId', 'clientId', 'workspaceId'] as const;
const KEY = [...SCOPE, 'receiptId'] as const;
const OUTCOMES = [
  'observed_success',
  'observed_failure',
  'observed_denied',
  'observed_cancelled',
  'unknown',
] as const;

export interface AuditReceiptKey extends WorkspaceScope {
  receiptId: string;
}

export interface AuditReceiptV1 extends AuditReceiptKey {
  schemaVersion: 1;
  operationId: string;
  sessionId: string;
  sourceRevision: string;
  contractSha256: string;
  observedAt: string;
  outcome: (typeof OUTCOMES)[number];
  elapsedMs: number | null;
  evidenceId: string | null;
  evidenceSha256: string | null;
}

function invalid(): never {
  throw new Error('INVALID_AUDIT_RECEIPT');
}

function fields(input: unknown, keys: readonly string[]): Record<string, unknown> {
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

function id(input: unknown): string {
  return field(input, 36, ID);
}

function scopeFields(data: Record<string, unknown>): WorkspaceScope {
  return {
    ownerId: id(data.ownerId),
    projectId: id(data.projectId),
    clientId: id(data.clientId),
    workspaceId: id(data.workspaceId),
  };
}

function validate(input: unknown): AuditReceiptV1 {
  const data = fields(input, [
    'schemaVersion',
    ...KEY,
    'operationId',
    'sessionId',
    'sourceRevision',
    'contractSha256',
    'observedAt',
    'outcome',
    'elapsedMs',
    'evidenceId',
    'evidenceSha256',
  ]);
  if (data.schemaVersion !== 1 || !OUTCOMES.some((item) => item === data.outcome)) return invalid();
  const observedAt = field(data.observedAt, 24, UTC);
  const time = new Date(observedAt);
  if (!Number.isFinite(time.getTime()) || time.toISOString() !== observedAt) return invalid();
  const elapsedMs = data.elapsedMs;
  if (
    elapsedMs !== null &&
    (typeof elapsedMs !== 'number' ||
      !Number.isSafeInteger(elapsedMs) ||
      elapsedMs < 0 ||
      elapsedMs > 86_400_000)
  ) {
    return invalid();
  }
  const evidenceId = data.evidenceId === null ? null : id(data.evidenceId);
  const evidenceSha256 = data.evidenceSha256 === null ? null : field(data.evidenceSha256, 64, DIGEST);
  if ((evidenceId === null) !== (evidenceSha256 === null)) return invalid();
  const outcome = data.outcome as AuditReceiptV1['outcome'];
  if (outcome !== 'unknown' && evidenceId === null) return invalid();
  return {
    schemaVersion: 1,
    ...scopeFields(data),
    receiptId: id(data.receiptId),
    operationId: id(data.operationId),
    sessionId: id(data.sessionId),
    sourceRevision: field(data.sourceRevision, 40, REVISION),
    contractSha256: field(data.contractSha256, 64, DIGEST),
    observedAt,
    outcome,
    elapsedMs,
    evidenceId,
    evidenceSha256,
  };
}

function digest(json: string): string {
  return createHash('sha256').update(json, 'utf8').digest('hex');
}

function checkScope(record: WorkspaceScope, expected: WorkspaceScope): void {
  if (SCOPE.some((key) => record[key] !== expected[key])) throw new Error('AUDIT_RECEIPT_SCOPE_MISMATCH');
}

export function encodeReceipt(input: unknown): { json: string; sha256: string } {
  const json = JSON.stringify(validate(input));
  if (Buffer.byteLength(json, 'utf8') > MAX_BYTES) return invalid();
  return { json, sha256: digest(json) };
}

/**
 * A digest detects changed bytes relative to the supplied pin, not authenticity,
 * authority, truthful outcomes, or actual redaction of referenced evidence.
 * No raw argument, result, credential or executable payload is accepted.
 */
export function verifyReceipt(json: string, sha256: string, expected: AuditReceiptKey): AuditReceiptV1 {
  if (typeof json !== 'string' || Buffer.byteLength(json, 'utf8') > MAX_BYTES) return invalid();
  if (digest(json) !== field(sha256, 64, DIGEST)) throw new Error('AUDIT_RECEIPT_INTEGRITY_MISMATCH');
  const key = fields(expected, KEY);
  const scope = scopeFields(key);
  const receiptId = id(key.receiptId);
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return invalid();
  }
  const record = validate(parsed);
  if (JSON.stringify(record) !== json) return invalid();
  checkScope(record, scope);
  if (record.receiptId !== receiptId) throw new Error('AUDIT_RECEIPT_SCOPE_MISMATCH');
  return record;
}

/**
 * Immutable observation records on an already admitted database handle.
 * Caller supplies trusted scope; this module never authenticates callers or
 * admits filesystem paths. The same operation may have multiple observations.
 * Duplicate receipt IDs are archival deduplication, NOT execution deduplication.
 */
export class AuditReceiptStore {
  readonly #db: DatabaseSync;
  readonly #scope: WorkspaceScope;

  constructor(db: DatabaseSync, scope: WorkspaceScope) {
    this.#scope = Object.freeze(scopeFields(fields(scope, SCOPE)));
    this.#db = db;
    db.exec(`CREATE TABLE IF NOT EXISTS mterm_audit_receipts_v1 (
      owner_id TEXT NOT NULL, project_id TEXT NOT NULL, client_id TEXT NOT NULL,
      workspace_id TEXT NOT NULL, receipt_id TEXT NOT NULL,
      json TEXT NOT NULL CHECK(length(json) <= 4096),
      digest TEXT NOT NULL CHECK(length(digest) = 64),
      PRIMARY KEY (owner_id, project_id, client_id, workspace_id, receipt_id)
    ) STRICT, WITHOUT ROWID`);
  }

  get(receiptId: string): AuditReceiptV1 | undefined {
    const key = { ...this.#scope, receiptId: id(receiptId) };
    const row = this.#db
      .prepare(
        `SELECT CASE WHEN typeof(json) = 'text' AND length(CAST(json AS BLOB)) <= ${MAX_BYTES} THEN json END AS json,
          CASE WHEN typeof(digest) = 'text' AND length(CAST(digest AS BLOB)) = 64 THEN digest END AS digest
          FROM mterm_audit_receipts_v1 WHERE owner_id = ? AND project_id = ? AND client_id = ? AND workspace_id = ? AND receipt_id = ?`,
      )
      .get(key.ownerId, key.projectId, key.clientId, key.workspaceId, key.receiptId);
    if (!row) return undefined;
    if (typeof row.json !== 'string' || typeof row.digest !== 'string') return invalid();
    return verifyReceipt(row.json, row.digest, key);
  }

  record(input: unknown): 'created' | 'existing' {
    const record = validate(input);
    checkScope(record, this.#scope);
    const encoded = encodeReceipt(record);
    const result = this.#db
      .prepare(
        `INSERT INTO mterm_audit_receipts_v1 (owner_id, project_id, client_id, workspace_id, receipt_id, json, digest)
          SELECT ?, ?, ?, ?, ?, ?, ?
          WHERE (SELECT COUNT(*) FROM mterm_audit_receipts_v1
            WHERE owner_id = ? AND project_id = ? AND client_id = ? AND workspace_id = ?) < 256
          AND (SELECT COUNT(*) FROM mterm_audit_receipts_v1) < 4096
          ON CONFLICT (owner_id, project_id, client_id, workspace_id, receipt_id) DO NOTHING`,
      )
      .run(
        record.ownerId,
        record.projectId,
        record.clientId,
        record.workspaceId,
        record.receiptId,
        encoded.json,
        encoded.sha256,
        record.ownerId,
        record.projectId,
        record.clientId,
        record.workspaceId,
      );
    if (result.changes === 1 || result.changes === 1n) return 'created';
    const current = this.get(record.receiptId);
    if (!current) throw new Error('AUDIT_RECEIPT_LIMIT');
    if (encodeReceipt(current).json !== encoded.json) throw new Error('AUDIT_RECEIPT_CONFLICT');
    return 'existing';
  }
}
