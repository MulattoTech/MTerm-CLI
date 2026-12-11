// SPDX-License-Identifier: MIT
// Synthetic SQLite fixture; fixed store operations only.
import { parentPort, workerData } from 'node:worker_threads';
import { DatabaseSync } from 'node:sqlite';
import { WorkspaceMetadataStore } from '../../dist/continuity/workspace-record.js';
import { AuditReceiptStore } from '../../dist/continuity/audit-receipt.js';
import { CheckpointArchive } from '../../dist/continuity/checkpoint-archive.js';

const { file, kind, scope, record, checkpointId } = workerData;
const db = new DatabaseSync(file);
db.exec('PRAGMA busy_timeout = 5000');
let store;
if (kind === 'workspace') store = new WorkspaceMetadataStore(db, scope);
else if (kind === 'receipt') store = new AuditReceiptStore(db, scope);
else if (kind === 'checkpoint') store = new CheckpointArchive(db, scope);
else throw new Error('INVALID_FIXTURE_KIND');

parentPort.once('message', (message) => {
  let result;
  try {
    if (message !== 'go') throw new Error('INVALID_FIXTURE_MESSAGE');
    result = kind === 'checkpoint' ? store.save(checkpointId, record) : store.record(record);
  } catch (error) {
    result = String(error.message);
  } finally {
    db.close();
  }
  parentPort.postMessage({ result });
});
parentPort.postMessage({ ready: true });
