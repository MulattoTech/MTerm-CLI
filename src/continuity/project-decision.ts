// SPDX-License-Identifier: MIT
// Non-executing, source-linked project decision metadata. No raw note or evidence retention.
import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { WorkspaceScope } from './workspace-record.js';

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const REVISION = /^[0-9a-f]{40}$/;
const DIGEST = /^[0-9a-f]{64}$/;
const UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const MAX_BYTES = 8192;
const MAX_ARTIFACT_BYTES = 1048576;
const SCOPE = ['ownerId', 'projectId', 'clientId', 'workspaceId'] as const;
const KEY = [...SCOPE, 'decisionId', 'repositoryId', 'sourceRevision'] as const;
const BASES = ['observed', 'model_summary', 'hypothesis'] as const;
const DISPOSITIONS = ['proposed', 'recorded', 'superseded', 'unresolved'] as const;
const KINDS = ['source_snapshot', 'test_receipt', 'review_receipt', 'design_record'] as const;

export interface ProjectDecisionKey extends WorkspaceScope {
  decisionId: string;
  repositoryId: string;
  sourceRevision: string;
}

export interface ProjectDecisionEvidence {
  id: string;
  kind: (typeof KINDS)[number];
  sha256: string;
}

export interface ProjectDecisionV1 extends ProjectDecisionKey {
  schemaVersion: 1;
  recordedAt: string;
  basis: (typeof BASES)[number];
  disposition: (typeof DISPOSITIONS)[number];
  noteSha256: string;
  evidence: ProjectDecisionEvidence[];
}

function invalid(): never {
  throw new Error('INVALID_PROJECT_DECISION');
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

function keyFields(data: Record<string, unknown>): ProjectDecisionKey {
  return {
    ...scopeFields(data),
    decisionId: id(data.decisionId),
    repositoryId: id(data.repositoryId),
    sourceRevision: field(data.sourceRevision, 40, REVISION),
  };
}

function evidenceFields(input: unknown): ProjectDecisionEvidence[] {
  if (!Array.isArray(input) || input.length > 16) return invalid();
  if (Reflect.ownKeys(input).length !== input.length + 1) return invalid();
  const seen = new Set<string>();
  const result: ProjectDecisionEvidence[] = [];
  for (let index = 0; index < input.length; index++) {
    const item = Object.getOwnPropertyDescriptor(input, String(index));
    if (!item || !item.enumerable || !('value' in item)) return invalid();
    const data = fields(item.value, ['id', 'kind', 'sha256']);
    const evidenceId = id(data.id);
    if (seen.has(evidenceId) || !KINDS.some((kind) => kind === data.kind)) return invalid();
    seen.add(evidenceId);
    result.push({
      id: evidenceId,
      kind: data.kind as ProjectDecisionEvidence['kind'],
      sha256: field(data.sha256, 64, DIGEST),
    });
  }
  return result;
}

function validate(input: unknown): ProjectDecisionV1 {
  const data = fields(input, [
    'schemaVersion',
    ...KEY,
    'recordedAt',
    'basis',
    'disposition',
    'noteSha256',
    'evidence',
  ]);
  if (
    data.schemaVersion !== 1 ||
    !BASES.some((item) => item === data.basis) ||
    !DISPOSITIONS.some((item) => item === data.disposition)
  ) {
    return invalid();
  }
  const recordedAt = field(data.recordedAt, 24, UTC);
  const time = new Date(recordedAt);
  if (!Number.isFinite(time.getTime()) || time.toISOString() !== recordedAt) return invalid();
  const evidence = evidenceFields(data.evidence);
  if (data.basis === 'observed' && evidence.length === 0) return invalid();
  if (data.basis === 'hypothesis' && data.disposition === 'recorded') return invalid();
  return {
    schemaVersion: 1,
    ...keyFields(data),
    recordedAt,
    basis: data.basis as ProjectDecisionV1['basis'],
    disposition: data.disposition as ProjectDecisionV1['disposition'],
    noteSha256: field(data.noteSha256, 64, DIGEST),
    evidence,
  };
}

function digest(data: string | Uint8Array): string {
  return createHash('sha256').update(data).digest('hex');
}

function checkScope(record: WorkspaceScope, expected: WorkspaceScope): void {
  if (SCOPE.some((key) => record[key] !== expected[key])) throw new Error('PROJECT_DECISION_SCOPE_MISMATCH');
}

export function encodeDecision(input: unknown): { json: string; sha256: string } {
  const json = JSON.stringify(validate(input));
  if (Buffer.byteLength(json, 'utf8') > MAX_BYTES) return invalid();
  return { json, sha256: digest(json) };
}

/** Exact-byte consistency only. No claim of authorization, approval, redaction or truthful provenance. */
export function verifyDecision(
  json: string,
  sha256: string,
  expected: ProjectDecisionKey,
): ProjectDecisionV1 {
  if (typeof json !== 'string' || Buffer.byteLength(json, 'utf8') > MAX_BYTES) return invalid();
  if (digest(json) !== field(sha256, 64, DIGEST)) throw new Error('PROJECT_DECISION_INTEGRITY_MISMATCH');
  const key = keyFields(fields(expected, KEY));
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return invalid();
  }
  const record = validate(parsed);
  if (JSON.stringify(record) !== json) return invalid();
  if (KEY.some((name) => record[name] !== key[name])) throw new Error('PROJECT_DECISION_SCOPE_MISMATCH');
  return record;
}

/**
 * Verifies explicitly supplied bounded bytes against an exact metadata reference.
 * The caller must independently admit the bytes and verify their provenance and
 * redaction. This function does not fetch, retain, interpret, or execute them.
 */
export function verifyDecisionBytes(
  json: string,
  sha256: string,
  expected: ProjectDecisionKey,
  evidenceId: string | null,
  bytes: Uint8Array,
): void {
  const record = verifyDecision(json, sha256, expected);
  if (!(bytes instanceof Uint8Array) || bytes.byteLength > MAX_ARTIFACT_BYTES) return invalid();
  const pin =
    evidenceId === null
      ? record.noteSha256
      : record.evidence.find((item) => item.id === id(evidenceId))?.sha256;
  if (!pin) throw new Error('PROJECT_DECISION_UNKNOWN_EVIDENCE');
  if (digest(bytes) !== pin) throw new Error('PROJECT_DECISION_BYTES_MISMATCH');
}

/** Immutable metadata only, on a previously admitted database handle. No automatic deletion. */
export class ProjectDecisionStore {
  readonly #db: DatabaseSync;
  readonly #scope: WorkspaceScope;

  constructor(db: DatabaseSync, scope: WorkspaceScope) {
    this.#db = db;
    this.#scope = Object.freeze(scopeFields(fields(scope, SCOPE)));
    db.exec(`CREATE TABLE IF NOT EXISTS mterm_project_decisions_v1 (
      owner_id TEXT NOT NULL, project_id TEXT NOT NULL, client_id TEXT NOT NULL,
      workspace_id TEXT NOT NULL, decision_id TEXT NOT NULL,
      repository_id TEXT NOT NULL, source_revision TEXT NOT NULL,
      json TEXT NOT NULL CHECK(length(json) <= 8192),
      digest TEXT NOT NULL CHECK(length(digest) = 64),
      PRIMARY KEY(owner_id, project_id, client_id, workspace_id, decision_id)
    ) STRICT, WITHOUT ROWID`);
  }

  #scopeKey(): [string, string, string, string] {
    const s = this.#scope;
    return [s.ownerId, s.projectId, s.clientId, s.workspaceId];
  }

  #row(decisionId: string) {
    return this.#db
      .prepare(
        `SELECT CASE WHEN typeof(repository_id) = 'text' AND length(CAST(repository_id AS BLOB)) = 36 THEN repository_id END AS repository_id,
          CASE WHEN typeof(source_revision) = 'text' AND length(CAST(source_revision AS BLOB)) = 40 THEN source_revision END AS source_revision,
          CASE WHEN typeof(json) = 'text' AND length(CAST(json AS BLOB)) <= ${MAX_BYTES} THEN json END AS json,
          CASE WHEN typeof(digest) = 'text' AND length(CAST(digest AS BLOB)) = 64 THEN digest END AS digest
          FROM mterm_project_decisions_v1 WHERE owner_id = ? AND project_id = ? AND client_id = ? AND workspace_id = ? AND decision_id = ?`,
      )
      .get(...this.#scopeKey(), decisionId);
  }

  get(decisionId: string, repositoryId: string, sourceRevision: string): ProjectDecisionV1 | undefined {
    const key = keyFields({ ...this.#scope, decisionId, repositoryId, sourceRevision });
    const row = this.#row(key.decisionId);
    if (!row) return undefined;
    if (typeof row.json !== 'string' || typeof row.digest !== 'string') return invalid();
    const record = verifyDecision(row.json, row.digest, key);
    if (record.repositoryId !== row.repository_id || record.sourceRevision !== row.source_revision) {
      throw new Error('PROJECT_DECISION_SCOPE_MISMATCH');
    }
    return record;
  }

  record(input: unknown): 'created' | 'existing' {
    const record = validate(input);
    checkScope(record, this.#scope);
    const encoded = encodeDecision(record);
    const scope = this.#scopeKey();
    const result = this.#db
      .prepare(
        `INSERT INTO mterm_project_decisions_v1
          (owner_id, project_id, client_id, workspace_id, decision_id, repository_id, source_revision, json, digest)
          SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?
          WHERE (SELECT COUNT(*) FROM mterm_project_decisions_v1
            WHERE owner_id = ? AND project_id = ? AND client_id = ? AND workspace_id = ?) < 128
          AND (SELECT COUNT(*) FROM mterm_project_decisions_v1) < 4096
          ON CONFLICT(owner_id, project_id, client_id, workspace_id, decision_id) DO NOTHING`,
      )
      .run(
        ...scope,
        record.decisionId,
        record.repositoryId,
        record.sourceRevision,
        encoded.json,
        encoded.sha256,
        ...scope,
      );
    if (result.changes === 1 || result.changes === 1n) return 'created';
    const row = this.#row(record.decisionId);
    if (!row) throw new Error('PROJECT_DECISION_LIMIT');
    const previous = this.get(
      record.decisionId,
      id(row.repository_id),
      field(row.source_revision, 40, REVISION),
    );
    if (!previous || encodeDecision(previous).json !== encoded.json)
      throw new Error('PROJECT_DECISION_CONFLICT');
    return 'existing';
  }
}
