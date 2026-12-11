// SPDX-License-Identifier: MIT
// Local metadata only. The caller owns database admission and real RootPolicy checks.
import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const REVISION = /^[0-9a-f]{40}$/;
const DIGEST = /^[0-9a-f]{64}$/;
const UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const MAX_BYTES = 4096;
const TENANT_KEYS = ['ownerId', 'projectId', 'clientId'] as const;
const SCOPE_KEYS = [...TENANT_KEYS, 'workspaceId'] as const;

export interface WorkspaceTenant {
  ownerId: string;
  projectId: string;
  clientId: string;
}

export interface WorkspaceScope extends WorkspaceTenant {
  workspaceId: string;
}

/** Opaque correlation IDs, not permissions, paths, credentials or authority. */
export interface WorkspaceRecordV1 extends WorkspaceScope {
  schemaVersion: 1;
  rootBindingId: string;
  sourceRevision: string;
  observedAt: string;
}

function invalid(): never {
  throw new Error('INVALID_WORKSPACE_RECORD');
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

function value(input: unknown, size: number, pattern: RegExp): string {
  if (typeof input !== 'string' || input.length !== size || !pattern.test(input)) return invalid();
  return input;
}

function tenantFields(input: Record<string, unknown>): WorkspaceTenant {
  return {
    ownerId: value(input.ownerId, 36, ID),
    projectId: value(input.projectId, 36, ID),
    clientId: value(input.clientId, 36, ID),
  };
}

function scopeFields(input: Record<string, unknown>): WorkspaceScope {
  return { ...tenantFields(input), workspaceId: value(input.workspaceId, 36, ID) };
}

function validate(input: unknown): WorkspaceRecordV1 {
  const data = fields(input, [
    'schemaVersion',
    ...SCOPE_KEYS,
    'rootBindingId',
    'sourceRevision',
    'observedAt',
  ]);
  if (data.schemaVersion !== 1) return invalid();
  const observedAt = value(data.observedAt, 24, UTC);
  const time = new Date(observedAt);
  if (!Number.isFinite(time.getTime()) || time.toISOString() !== observedAt) return invalid();
  return {
    schemaVersion: 1,
    ...scopeFields(data),
    rootBindingId: value(data.rootBindingId, 36, ID),
    sourceRevision: value(data.sourceRevision, 40, REVISION),
    observedAt,
  };
}

function digest(json: string): string {
  return createHash('sha256').update(json, 'utf8').digest('hex');
}

function checkTenant(record: WorkspaceTenant, expected: WorkspaceTenant): void {
  if (TENANT_KEYS.some((key) => record[key] !== expected[key])) throw new Error('WORKSPACE_SCOPE_MISMATCH');
}

export function encodeWorkspace(input: unknown): { json: string; sha256: string } {
  const json = JSON.stringify(validate(input));
  if (Buffer.byteLength(json, 'utf8') > MAX_BYTES) return invalid();
  return { json, sha256: digest(json) };
}

/** The digest checks bytes, not provenance, authenticity or present-day permissions. */
export function verifyWorkspace(json: string, sha256: string, expected: WorkspaceScope): WorkspaceRecordV1 {
  if (typeof json !== 'string' || Buffer.byteLength(json, 'utf8') > MAX_BYTES) return invalid();
  if (digest(json) !== value(sha256, 64, DIGEST)) throw new Error('WORKSPACE_INTEGRITY_MISMATCH');
  const scope = scopeFields(fields(expected, SCOPE_KEYS));
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return invalid();
  }
  const record = validate(parsed);
  if (JSON.stringify(record) !== json) return invalid();
  checkTenant(record, scope);
  if (record.workspaceId !== scope.workspaceId) throw new Error('WORKSPACE_SCOPE_MISMATCH');
  return record;
}

/**
 * Immutable first-observation metadata store, not a permission registry.
 * The trusted embedding application supplies an already-admitted database handle
 * and authenticated tenant identifiers. This module never opens a path, launches
 * a process, changes a root, or grants authorization. No MCP exposure yet.
 */
export class WorkspaceMetadataStore {
  readonly #db: DatabaseSync;
  readonly #tenant: WorkspaceTenant;

  constructor(db: DatabaseSync, tenant: WorkspaceTenant) {
    this.#tenant = Object.freeze(tenantFields(fields(tenant, TENANT_KEYS)));
    this.#db = db;
    db.exec(`CREATE TABLE IF NOT EXISTS mterm_workspace_records_v1 (
      owner_id TEXT NOT NULL, project_id TEXT NOT NULL, client_id TEXT NOT NULL,
      workspace_id TEXT NOT NULL, json TEXT NOT NULL, digest TEXT NOT NULL,
      PRIMARY KEY (owner_id, project_id, client_id, workspace_id)
    ) STRICT, WITHOUT ROWID`);
  }

  get(workspaceId: string): WorkspaceRecordV1 | undefined {
    const scope = { ...this.#tenant, workspaceId: value(workspaceId, 36, ID) };
    const row = this.#db
      .prepare(
        `SELECT CASE WHEN typeof(json) = 'text' AND length(CAST(json AS BLOB)) <= ${MAX_BYTES} THEN json END AS json,
          CASE WHEN typeof(digest) = 'text' AND length(CAST(digest AS BLOB)) = 64 THEN digest END AS digest
          FROM mterm_workspace_records_v1 WHERE owner_id = ? AND project_id = ? AND client_id = ? AND workspace_id = ?`,
      )
      .get(scope.ownerId, scope.projectId, scope.clientId, scope.workspaceId);
    if (!row) return undefined;
    if (typeof row.json !== 'string' || typeof row.digest !== 'string') return invalid();
    return verifyWorkspace(row.json, row.digest, scope);
  }

  /** Historical summaries only, within the caller-admitted tenant. Not an access grant. */
  listObservations(): Array<Pick<WorkspaceRecordV1, 'workspaceId' | 'sourceRevision' | 'observedAt'>> {
    const tenant = this.#tenant;
    const rows = this.#db
      .prepare(
        `SELECT CASE WHEN typeof(workspace_id) = 'text' AND length(CAST(workspace_id AS BLOB)) = 36 THEN workspace_id END AS workspace_id,
      CASE WHEN typeof(json) = 'text' AND length(CAST(json AS BLOB)) <= ${MAX_BYTES} THEN json END AS json,
      CASE WHEN typeof(digest) = 'text' AND length(CAST(digest AS BLOB)) = 64 THEN digest END AS digest
      FROM mterm_workspace_records_v1 WHERE owner_id = ? AND project_id = ? AND client_id = ?
      ORDER BY workspace_id LIMIT 129`,
      )
      .all(tenant.ownerId, tenant.projectId, tenant.clientId);
    if (rows.length > 128) throw new Error('WORKSPACE_RECORD_LIMIT');
    return rows.map((row) => {
      if (typeof row.json !== 'string' || typeof row.digest !== 'string') return invalid();
      const workspaceId = value(row.workspace_id, 36, ID);
      const record = verifyWorkspace(row.json, row.digest, { ...tenant, workspaceId });
      return { workspaceId, sourceRevision: record.sourceRevision, observedAt: record.observedAt };
    });
  }

  record(input: unknown): 'created' | 'existing' {
    const record = validate(input);
    checkTenant(record, this.#tenant);
    const encoded = encodeWorkspace(record);
    const result = this.#db
      .prepare(
        `INSERT INTO mterm_workspace_records_v1 (owner_id, project_id, client_id, workspace_id, json, digest)
          SELECT ?, ?, ?, ?, ?, ?
          WHERE (SELECT COUNT(*) FROM mterm_workspace_records_v1
            WHERE owner_id = ? AND project_id = ? AND client_id = ?) < 128
          AND (SELECT COUNT(*) FROM mterm_workspace_records_v1) < 4096
          ON CONFLICT (owner_id, project_id, client_id, workspace_id) DO NOTHING`,
      )
      .run(
        record.ownerId,
        record.projectId,
        record.clientId,
        record.workspaceId,
        encoded.json,
        encoded.sha256,
        record.ownerId,
        record.projectId,
        record.clientId,
      );
    if (result.changes === 1 || result.changes === 1n) return 'created';
    const current = this.get(record.workspaceId);
    if (!current) throw new Error('WORKSPACE_RECORD_LIMIT');
    if (encodeWorkspace(current).json !== encoded.json) throw new Error('WORKSPACE_RECORD_CONFLICT');
    return 'existing';
  }
}
