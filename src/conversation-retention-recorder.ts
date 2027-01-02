// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-metadata-history (OpenAI / GPT-6; self-reported)
import { createHash } from 'node:crypto';
import { mkdir, open, readFile, lstat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import {
  appendConversationObservation,
  safeArchiveFolderName,
  type ConversationObservation,
} from './conversation-retention.js';
import {
  appendStoredObservation,
  withJournalLock,
  type StoreAppend,
} from './conversation-retention-store.js';

export interface ConversationAttachmentReference {
  id: string;
  name: string;
  kind: 'reference';
}
export interface ConversationEnvelope {
  conversationId: string;
  title: string;
  project: string | null;
  url: string;
  attachments: ConversationAttachmentReference[];
  observedAt: string;
}
export interface ValidatedConversationEnvelope extends ConversationEnvelope {
  schemaVersion: 1;
}
export interface MetadataRevision extends ValidatedConversationEnvelope {
  revision: number;
  digest: string;
}

function boundedText(value: unknown, max: number, label: string): string {
  if (typeof value !== 'string' || !value.trim() || Buffer.byteLength(value, 'utf8') > max) {
    throw new TypeError('Invalid ' + label + '.');
  }
  return value;
}
export function validateConversationEnvelope(value: ConversationEnvelope): ValidatedConversationEnvelope {
  if (!value || typeof value !== 'object') throw new TypeError('Metadata must be an object.');
  const conversationId = boundedText(value.conversationId, 128, 'conversation id');
  safeArchiveFolderName('validation', conversationId);
  const title = boundedText(value.title, 256, 'title');
  const project = value.project === null ? null : boundedText(value.project, 256, 'project');
  const rawUrl = boundedText(value.url, 2048, 'URL');
  const url = new URL(rawUrl);
  if (
    url.protocol !== 'https:' ||
    url.hostname !== 'chatgpt.com' ||
    url.username ||
    url.password ||
    url.port ||
    url.search ||
    url.hash ||
    url.href !== rawUrl
  ) {
    throw new TypeError('Only canonical ChatGPT conversation URLs are allowed.');
  }
  const segments = url.pathname.split('/').filter(Boolean);
  const expected =
    (segments.length === 2 && segments[0] === 'c') ||
    (segments.length === 3 && /^g-[a-z0-9-]+$/.test(segments[0] ?? '') && segments[1] === 'c');
  if (!expected || (segments.at(-1) ?? '') !== conversationId) {
    throw new TypeError('Conversation URL identity mismatch.');
  }
  if (!Array.isArray(value.attachments) || value.attachments.length > 100) {
    throw new TypeError('Attachment references must be bounded.');
  }
  const attachments = value.attachments.map((attachment) => {
    if (!attachment || attachment.kind !== 'reference')
      throw new TypeError('Only attachment references are allowed.');
    const id = boundedText(attachment.id, 128, 'attachment id');
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._:-]*$/.test(id)) throw new TypeError('Invalid attachment id.');
    const name = boundedText(attachment.name, 255, 'attachment name');
    if (name === '.' || name === '..' || /[\\/:*?"<>|\u0000-\u001f]/.test(name)) {
      throw new TypeError('Unsafe attachment display name.');
    }
    return { id, name, kind: 'reference' as const };
  });
  appendConversationObservation([], {
    conversationId,
    messageId: 'metadata-validation',
    source: 'chatgpt-web',
    role: 'user',
    content: '',
    status: 'final',
    observedAt: value.observedAt,
  });
  return {
    schemaVersion: 1,
    conversationId,
    title,
    project,
    url: rawUrl,
    attachments,
    observedAt: value.observedAt,
  };
}

function directoryFor(root: string, conversationId: string): string {
  return join(root, safeArchiveFolderName('', conversationId)); // stable even when the title changes
}
function signature(envelope: ValidatedConversationEnvelope): string {
  return JSON.stringify([
    envelope.conversationId,
    envelope.title,
    envelope.project,
    envelope.url,
    envelope.attachments,
  ]);
}
function asRevision(envelope: ValidatedConversationEnvelope, revision: number): MetadataRevision {
  const digest = createHash('sha256').update(signature(envelope)).digest('hex');
  return { ...envelope, revision, digest };
}
async function assertOrdinaryFile(path: string): Promise<void> {
  const stat = await lstat(path);
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('Unsafe metadata file.');
}
async function replayUnlocked(directory: string, id: string): Promise<MetadataRevision[]> {
  const initialPath = join(directory, 'metadata.v1.json');
  let initial: ValidatedConversationEnvelope;
  try {
    await assertOrdinaryFile(initialPath);
    initial = JSON.parse(await readFile(initialPath, 'utf8')) as ValidatedConversationEnvelope;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
  if (
    initial.schemaVersion !== 1 ||
    initial.conversationId !== id ||
    JSON.stringify(validateConversationEnvelope(initial)) !== JSON.stringify(initial)
  ) {
    throw new Error('Invalid original conversation metadata.');
  }
  const revisions: MetadataRevision[] = [asRevision(initial, 1)];
  const journal = join(directory, 'metadata-revisions.v1.jsonl');
  await assertPlainJournal(journal);
  let file;
  try {
    file = await open(journal, 'r+');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return revisions;
    throw error;
  }
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > 4 * 1024 * 1024) throw new Error('Invalid metadata revision journal.');
    const buffer = await file.readFile();
    const end = buffer.lastIndexOf(10) + 1;
    for (const line of buffer.subarray(0, end).toString('utf8').split('\n').filter(Boolean)) {
      let claimed: MetadataRevision;
      try {
        claimed = JSON.parse(line) as MetadataRevision;
      } catch {
        throw new Error('Malformed metadata revision journal.');
      }
      const valid = validateConversationEnvelope(claimed);
      const expected = asRevision(valid, revisions.length + 1);
      if (
        valid.conversationId !== id ||
        signature(valid) === signature(revisions[revisions.length - 1]!) ||
        JSON.stringify(expected) !== JSON.stringify(claimed)
      ) {
        throw new Error('Metadata revision journal integrity mismatch.');
      }
      revisions.push(expected);
    }
    if (end !== buffer.length) {
      await file.truncate(end);
      await file.sync();
    }
    return revisions;
  } finally {
    await file.close();
  }
}
// A linked journal could redirect reads, truncation or appends outside the archive.
async function assertPlainJournal(path: string): Promise<void> {
  try {
    const stat = await lstat(path);
    if (!stat.isFile() || stat.nlink > 1) throw new Error('Unsafe metadata journal.');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}
export async function replayConversationMetadata(
  root: string,
  conversationId: string,
): Promise<{ revisions: MetadataRevision[] }> {
  const directory = directoryFor(root, conversationId);
  await mkdir(directory, { recursive: true });
  return withJournalLock(directory, async () => ({
    revisions: await replayUnlocked(directory, conversationId),
  }));
}

/** Explicit local-only metadata intake, no browser scrape or attachment downloads. */
export async function recordLocalConversationObservation(
  root: string,
  envelope: ConversationEnvelope,
  observation: ConversationObservation,
): Promise<StoreAppend> {
  const validated = validateConversationEnvelope(envelope);
  if (observation.conversationId !== validated.conversationId)
    throw new TypeError('Observation identity mismatch.');
  appendConversationObservation([], observation);
  const directory = directoryFor(root, validated.conversationId);
  await mkdir(directory, { recursive: true });
  await withJournalLock(directory, async () => {
    const initialPath = join(directory, 'metadata.v1.json');
    const revisions = await replayUnlocked(directory, validated.conversationId);
    if (revisions.length === 0) {
      const file = await open(initialPath, 'wx', 0o600);
      try {
        await file.writeFile(JSON.stringify(validated) + '\n');
        await file.sync();
      } finally {
        await file.close();
      }
      return;
    }
    if (signature(revisions[revisions.length - 1]!) === signature(validated)) return;
    const revision = asRevision(validated, revisions.length + 1);
    await assertPlainJournal(join(directory, 'metadata-revisions.v1.jsonl'));
    const file = await open(join(directory, 'metadata-revisions.v1.jsonl'), 'a', 0o600);
    try {
      const stat = await file.stat();
      const frame = JSON.stringify(revision) + '\n';
      if (stat.size + Buffer.byteLength(frame) > 4 * 1024 * 1024)
        throw new Error('Metadata journal limit exceeded.');
      await file.writeFile(frame);
      await file.sync();
    } finally {
      await file.close();
    }
  });
  return appendStoredObservation({ root, title: '', conversationId: validated.conversationId }, observation);
}
