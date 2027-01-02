// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-store (OpenAI / GPT-6; self-reported)
import { open, mkdir, lstat, readFile, unlink } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { join, resolve } from 'node:path';
import {
  appendConversationObservation,
  safeArchiveFolderName,
  type ConversationObservation,
  type ConversationRecord,
  type ObservationOutcome,
} from './conversation-retention.js';

const MAX_JOURNAL_BYTES = 16 * 1024 * 1024;

export interface StoreTarget {
  root: string;
  title: string;
  conversationId: string;
}

export interface StoreReplay {
  path: string;
  records: ConversationRecord[];
  repairedTail: boolean;
}

export interface StoreAppend extends StoreReplay {
  outcome: ObservationOutcome;
  event?: ConversationRecord;
}

function journalPath(target: StoreTarget): { directory: string; path: string } {
  if (!target || typeof target.root !== 'string' || !target.root.trim()) {
    throw new TypeError('A local archive root is required.');
  }
  const directory = join(resolve(target.root), safeArchiveFolderName(target.title, target.conversationId));
  return { directory, path: join(directory, 'events.v1.jsonl') };
}

async function assertNotLink(path: string): Promise<void> {
  try {
    const stat = await lstat(path);
    if (stat.isSymbolicLink()) throw new Error('Symbolic link archive targets are unsupported.');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}

/** Internal replay is called only while holding this conversation's exclusive lock. */
async function replayUnlocked(target: StoreTarget): Promise<StoreReplay> {
  const { directory, path } = journalPath(target);
  await assertNotLink(directory);
  await assertNotLink(path);
  let file;
  try {
    file = await open(path, 'r+');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return { path, records: [], repairedTail: false };
    }
    throw error;
  }
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > MAX_JOURNAL_BYTES) throw new Error('Invalid or oversized journal.');
    const buffer = Buffer.alloc(stat.size);
    let read = 0;
    while (read < buffer.length) {
      const result = await file.read(buffer, read, buffer.length - read, read);
      if (result.bytesRead === 0) throw new Error('Unexpected journal EOF.');
      read += result.bytesRead;
    }
    const lastNewline = buffer.lastIndexOf(10);
    const complete = buffer.subarray(0, lastNewline + 1);
    const repairedTail = complete.length !== buffer.length;
    const lines = complete.toString('utf8').split('\n').filter(Boolean);
    let records: ConversationRecord[] = [];
    for (const line of lines) {
      let claimed: ConversationRecord;
      try {
        claimed = JSON.parse(line) as ConversationRecord;
      } catch {
        throw new Error('Malformed complete journal frame.');
      }
      if (claimed.conversationId !== target.conversationId) {
        throw new Error('Journal conversation mismatch.');
      }
      const reconstructed = appendConversationObservation(records, claimed);
      if (
        reconstructed.outcome !== 'appended' ||
        !reconstructed.event ||
        JSON.stringify(reconstructed.event) !== JSON.stringify(claimed)
      ) {
        throw new Error('Journal revision or integrity mismatch.');
      }
      records = reconstructed.records;
    }
    if (repairedTail) {
      await file.truncate(complete.length);
      await file.sync();
    }
    return { path, records, repairedTail };
  } finally {
    await file.close();
  }
}

/** A persistent exclusive lock is deliberately never auto-stolen, even if old. */
export async function withJournalLock<T>(
  directory: string,
  action: () => Promise<T>,
  openExclusive: typeof open = open,
): Promise<T> {
  const lockPath = join(directory, 'events.v1.lock');
  const token = randomUUID();
  const payload = JSON.stringify({ token, pid: process.pid, startedAt: new Date().toISOString() });
  const deadline = Date.now() + 750;
  let handle;
  for (;;) {
    try {
      handle = await openExclusive(lockPath, 'wx', 0o600);
      break;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      // Windows may briefly deny a competing create while the previous lock is
      // being closed/unlinked. Retry only within the same bounded lock deadline.
      if (code !== 'EEXIST' && !(process.platform === 'win32' && code === 'EPERM')) throw error;
      if (Date.now() >= deadline) {
        throw new Error(
          'Conversation journal lock busy or abandoned; manual ownership verification required.',
        );
      }
      await delay(20);
    }
  }
  try {
    await handle.writeFile(payload, 'utf8');
    await handle.sync();
    return await action();
  } finally {
    await handle.close();
    // Refuse to remove a lock whose identity changed while this process was writing.
    if ((await readFile(lockPath, 'utf8').catch(() => '')) === payload) {
      await unlink(lockPath);
    }
  }
}

/** Public replay also holds the journal lock because repairing torn tails is a write. */
export async function replayStoredConversation(target: StoreTarget): Promise<StoreReplay> {
  const { directory } = journalPath(target);
  await assertNotLink(directory);
  await mkdir(resolve(target.root), { recursive: true });
  await mkdir(directory, { recursive: true });
  return withJournalLock(directory, () => replayUnlocked(target));
}

/** Local-only, per-conversation interprocess journal lock; no network listener. */
export async function appendStoredObservation(
  target: StoreTarget,
  observation: ConversationObservation,
): Promise<StoreAppend> {
  const { directory, path } = journalPath(target);
  if (observation.conversationId !== target.conversationId) {
    throw new Error('Observation does not belong to this conversation.');
  }
  await mkdir(resolve(target.root), { recursive: true });
  await assertNotLink(directory);
  await mkdir(directory, { recursive: true });
  return withJournalLock(directory, async () => {
    const replay = await replayUnlocked(target);
    const result = appendConversationObservation(replay.records, observation);
    if (result.outcome !== 'appended' || !result.event) {
      return { ...replay, outcome: result.outcome };
    }
    const file = await open(path, 'a');
    try {
      const stat = await file.stat();
      if (!stat.isFile()) throw new Error('Journal target is not a file.');
      const frame = JSON.stringify(result.event) + '\n';
      if (stat.size + Buffer.byteLength(frame) > MAX_JOURNAL_BYTES) {
        throw new Error('Journal exceeds configured size limit.');
      }
      await file.writeFile(frame, 'utf8');
      await file.sync();
    } finally {
      await file.close();
    }
    return {
      path,
      outcome: result.outcome,
      records: result.records,
      event: result.event,
      repairedTail: replay.repairedTail,
    };
  });
}
