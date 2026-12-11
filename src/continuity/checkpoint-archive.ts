// SPDX-License-Identifier: MIT
// Bounded historical metadata only; no restore, replay, execution, or permission grant.
import type { DatabaseSync } from 'node:sqlite';
import { encodeCheckpoint, verifyCheckpoint } from './checkpoint-format.js';
import type { TaskCheckpointV1 } from './checkpoint-format.js';
import type { WorkspaceScope } from './workspace-record.js';

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const REVISION = /^[0-9a-f]{40}$/;
const HISTORY_LIMIT = 64;
const SCOPE_KEYS = ['ownerId', 'projectId', 'clientId', 'workspaceId'] as const;

export interface CheckpointHistoryEntry {
  checkpointId: string;
  ordinal: number;
  sourceRevision: string;
  recordedAt: string;
  status: TaskCheckpointV1['status'];
  sha256: string;
}

function invalid(): never {
  throw new Error('INVALID_CHECKPOINT_ARCHIVE');
}

function field(input: unknown, size: number, pattern: RegExp): string {
  if (typeof input !== 'string' || input.length !== size || !pattern.test(input)) return invalid();
  return input;
}

function id(input: unknown): string {
  return field(input, 36, ID);
}

function scopeFields(input: unknown): WorkspaceScope {
  if (
    input === null ||
    typeof input !== 'object' ||
    (Object.getPrototypeOf(input) !== Object.prototype && Object.getPrototypeOf(input) !== null)
  ) {
    return invalid();
  }
  const own = Reflect.ownKeys(input);
  if (own.length !== SCOPE_KEYS.length || own.some((key) => !SCOPE_KEYS.some((item) => item === key))) {
    return invalid();
  }
  const value: Record<string, string> = Object.create(null);
  for (const key of SCOPE_KEYS) {
    const descriptor = Object.getOwnPropertyDescriptor(input, key);
    if (!descriptor || !descriptor.enumerable || !('value' in descriptor)) return invalid();
    value[key] = id(descriptor.value);
  }
  return {
    ownerId: value.ownerId!,
    projectId: value.projectId!,
    clientId: value.clientId!,
    workspaceId: value.workspaceId!,
  };
}

/**
 * A bounded immutable metadata archive on an already admitted SQLite handle.
 * Caller is responsible for database admission, authenticated scope and current
 * revision. Checksums detect inconsistency, not authenticity or authority.
 * Nothing in this class starts, restores or repeats an operation.
 */
export class CheckpointArchive {
  readonly #db: DatabaseSync;
  readonly #scope: WorkspaceScope;

  constructor(db: DatabaseSync, scope: WorkspaceScope) {
    this.#db = db;
    this.#scope = Object.freeze(scopeFields(scope));
    db.exec(`CREATE TABLE IF NOT EXISTS mterm_checkpoint_archive_v1 (
      owner_id TEXT NOT NULL, project_id TEXT NOT NULL, client_id TEXT NOT NULL,
      workspace_id TEXT NOT NULL, task_id TEXT NOT NULL, checkpoint_id TEXT NOT NULL,
      ordinal INTEGER NOT NULL CHECK(ordinal BETWEEN 1 AND 64),
      source_revision TEXT NOT NULL CHECK(length(source_revision) = 40),
      json TEXT NOT NULL CHECK(length(json) <= 16384),
      digest TEXT NOT NULL CHECK(length(digest) = 64),
      PRIMARY KEY(owner_id, project_id, client_id, workspace_id, task_id, checkpoint_id),
      UNIQUE(owner_id, project_id, client_id, workspace_id, task_id, ordinal)
    ) STRICT, WITHOUT ROWID`);
  }

  #taskKey(taskId: string): [string, string, string, string, string] {
    const s = this.#scope;
    return [s.ownerId, s.projectId, s.clientId, s.workspaceId, id(taskId)];
  }

  #row(taskId: string, checkpointId: string) {
    return this.#db
      .prepare(
        `SELECT CASE WHEN typeof(checkpoint_id) = 'text' AND length(CAST(checkpoint_id AS BLOB)) = 36 THEN checkpoint_id END AS checkpoint_id,
          CASE WHEN typeof(ordinal) = 'integer' AND ordinal BETWEEN 1 AND 64 THEN ordinal END AS ordinal,
          CASE WHEN typeof(source_revision) = 'text' AND length(CAST(source_revision AS BLOB)) = 40 THEN source_revision END AS source_revision,
          CASE WHEN typeof(json) = 'text' AND length(CAST(json AS BLOB)) <= 16384 THEN json END AS json,
          CASE WHEN typeof(digest) = 'text' AND length(CAST(digest AS BLOB)) = 64 THEN digest END AS digest
          FROM mterm_checkpoint_archive_v1 WHERE owner_id = ? AND project_id = ? AND client_id = ? AND workspace_id = ? AND task_id = ? AND checkpoint_id = ?`,
      )
      .get(...this.#taskKey(taskId), id(checkpointId));
  }

  #decode(row: Record<string, unknown>, taskId: string, expectedRevision?: string) {
    const checkpointId = id(row.checkpoint_id);
    const ordinal = row.ordinal;
    if (
      typeof ordinal !== 'number' ||
      !Number.isSafeInteger(ordinal) ||
      ordinal < 1 ||
      ordinal > HISTORY_LIMIT
    ) {
      return invalid();
    }
    const sourceRevision = field(row.source_revision, 40, REVISION);
    if (typeof row.json !== 'string' || typeof row.digest !== 'string') return invalid();
    const record = verifyCheckpoint(row.json, row.digest, {
      workspaceId: this.#scope.workspaceId,
      taskId,
      sourceRevision: expectedRevision ?? sourceRevision,
    });
    if (record.sourceRevision !== sourceRevision) throw new Error('CHECKPOINT_ARCHIVE_SCOPE_MISMATCH');
    return { checkpointId, ordinal, record, json: row.json, sha256: row.digest };
  }

  /** Returns historical metadata only after exact caller-supplied revision validation. */
  read(taskId: string, checkpointId: string, expectedRevision: string): TaskCheckpointV1 | undefined {
    const revision = field(expectedRevision, 40, REVISION);
    const row = this.#row(taskId, checkpointId);
    if (!row) return undefined;
    const decoded = this.#decode(row, taskId, revision);
    if (decoded.checkpointId !== checkpointId) return invalid();
    return decoded.record;
  }

  /** Historical observations can be stale; this method does not establish current state. */
  list(taskId: string): CheckpointHistoryEntry[] {
    const rows = this.#db
      .prepare(
        `SELECT CASE WHEN typeof(checkpoint_id) = 'text' AND length(CAST(checkpoint_id AS BLOB)) = 36 THEN checkpoint_id END AS checkpoint_id,
          CASE WHEN typeof(ordinal) = 'integer' AND ordinal BETWEEN 1 AND 64 THEN ordinal END AS ordinal,
          CASE WHEN typeof(source_revision) = 'text' AND length(CAST(source_revision AS BLOB)) = 40 THEN source_revision END AS source_revision,
          CASE WHEN typeof(json) = 'text' AND length(CAST(json AS BLOB)) <= 16384 THEN json END AS json,
          CASE WHEN typeof(digest) = 'text' AND length(CAST(digest AS BLOB)) = 64 THEN digest END AS digest
          FROM mterm_checkpoint_archive_v1 WHERE owner_id = ? AND project_id = ? AND client_id = ? AND workspace_id = ? AND task_id = ? ORDER BY ordinal LIMIT 65`,
      )
      .all(...this.#taskKey(taskId));
    if (rows.length > HISTORY_LIMIT) return invalid();
    return rows.map((row, index) => {
      const item = this.#decode(row, taskId);
      if (item.ordinal !== index + 1) return invalid();
      return {
        checkpointId: item.checkpointId,
        ordinal: item.ordinal,
        sourceRevision: item.record.sourceRevision,
        recordedAt: item.record.recordedAt,
        status: item.record.status,
        sha256: item.sha256,
      };
    });
  }

  /**
   * Single SQLite statement allocates a bounded insertion ordinal and inserts
   * metadata atomically. A full archive refuses a new entry; nothing is purged.
   * An existing ID is accepted only when its original canonical bytes agree.
   */
  save(checkpointId: string, input: unknown): 'created' | 'existing' {
    const key = id(checkpointId);
    const encoded = encodeCheckpoint(input);
    const record = JSON.parse(encoded.json) as TaskCheckpointV1;
    if (record.workspaceId !== this.#scope.workspaceId) throw new Error('CHECKPOINT_ARCHIVE_SCOPE_MISMATCH');
    const taskKey = this.#taskKey(record.taskId);
    const result = this.#db
      .prepare(
        `INSERT INTO mterm_checkpoint_archive_v1
          (owner_id, project_id, client_id, workspace_id, task_id, checkpoint_id, ordinal, source_revision, json, digest)
          SELECT ?, ?, ?, ?, ?, ?, COALESCE(MAX(ordinal), 0) + 1, ?, ?, ?
          FROM mterm_checkpoint_archive_v1
          WHERE owner_id = ? AND project_id = ? AND client_id = ? AND workspace_id = ? AND task_id = ?
          HAVING COUNT(*) < 64
          AND (SELECT COUNT(*) FROM mterm_checkpoint_archive_v1
            WHERE owner_id = ? AND project_id = ? AND client_id = ? AND workspace_id = ?) < 256
          AND (SELECT COUNT(*) FROM mterm_checkpoint_archive_v1) < 4096
          ON CONFLICT(owner_id, project_id, client_id, workspace_id, task_id, checkpoint_id) DO NOTHING`,
      )
      .run(
        ...taskKey,
        key,
        record.sourceRevision,
        encoded.json,
        encoded.sha256,
        ...taskKey,
        ...taskKey.slice(0, 4),
      );
    if (result.changes === 1 || result.changes === 1n) return 'created';
    const row = this.#row(record.taskId, key);
    if (!row) throw new Error('CHECKPOINT_ARCHIVE_LIMIT');
    const existing = this.#decode(row, record.taskId);
    if (existing.checkpointId !== key || existing.json !== encoded.json)
      throw new Error('CHECKPOINT_ARCHIVE_CONFLICT');
    return 'existing';
  }
}
