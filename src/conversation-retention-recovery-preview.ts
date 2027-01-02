// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-recovery-preview (OpenAI / GPT-6; self-reported)
import { createHash, timingSafeEqual } from 'node:crypto';
import { lstat, readFile, realpath } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, parse, relative, resolve, sep } from 'node:path';
import { validateConversationEnvelope } from './conversation-retention-recorder.js';
import { appendConversationObservation, safeArchiveFolderName } from './conversation-retention.js';
import type { LocalRecoveryPacket, RecoveryMessage } from './conversation-retention-recovery-packet.js';

const MAX_PREVIEW_BYTES = 256 * 1024;
const HEX_SHA = /^[a-f0-9]{64}$/;

export interface RecoveryPreviewRequest {
  path: string;
  expectedSha256: string;
  explicitOwnerRequest: boolean;
}
export interface RecoveryPreview {
  schemaVersion: 1;
  captureComplete: false;
  conversationId: string;
  title: string;
  project: string | null;
  messageCount: number;
  userMessages: number;
  assistantMessages: number;
  unfinishedMessages: number;
  attachmentReferenceCount: number;
  sha256: string;
  /** This preview never returns or submits message contents. */
  importPerformed: false;
}

function exactKeys(value: object, expected: readonly string[]): boolean {
  return Object.keys(value).sort().join('\0') === [...expected].sort().join('\0');
}
function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

async function verifyOrdinaryPath(path: string): Promise<void> {
  const resolved = resolve(path);
  const root = parse(resolved).root;
  let current = root;
  for (const part of relative(root, dirname(resolved)).split(sep).filter(Boolean)) {
    current = join(current, part);
    const stat = await lstat(current);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Unsafe preview directory.');
  }
  if (resolve(await realpath(dirname(resolved))).toLowerCase() !== dirname(resolved).toLowerCase()) {
    throw new Error('Preview directory redirects.');
  }
  const stat = await lstat(resolved);
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('Unsafe preview file.');
  if (stat.size > MAX_PREVIEW_BYTES) throw new Error('Recovery preview file exceeds size limit.');
}

/** Read-only import preview. The caller must supply the export's trusted checksum. */
export async function previewLocalRecoveryExport(request: RecoveryPreviewRequest): Promise<RecoveryPreview> {
  if (request.explicitOwnerRequest !== true) throw new Error('Explicit owner request required.');
  if (!request.path || !isAbsolute(request.path)) throw new Error('Absolute preview path required.');
  if (!HEX_SHA.test(request.expectedSha256)) throw new Error('Trusted SHA-256 is required.');
  await verifyOrdinaryPath(request.path);
  const bytes = await readFile(request.path);
  if (bytes.length > MAX_PREVIEW_BYTES) throw new Error('Recovery preview file exceeds size limit.');
  const actual = createHash('sha256').update(bytes).digest('hex');
  if (!timingSafeEqual(Buffer.from(actual, 'hex'), Buffer.from(request.expectedSha256, 'hex'))) {
    throw new Error('Recovery export checksum mismatch.');
  }
  let packet: unknown;
  try {
    packet = JSON.parse(bytes.toString('utf8'));
  } catch {
    throw new Error('Malformed recovery JSON.');
  }
  if (
    !isRecord(packet) ||
    !exactKeys(packet, ['schemaVersion', 'integrity', 'captureComplete', 'conversation', 'messages']) ||
    packet.schemaVersion !== 1 ||
    packet.integrity !== 'local-journal-replayed' ||
    packet.captureComplete !== false ||
    !isRecord(packet.conversation) ||
    !Array.isArray(packet.messages)
  ) {
    throw new Error('Invalid recovery packet schema.');
  }
  const candidate = packet as unknown as LocalRecoveryPacket;
  const validated = validateConversationEnvelope(candidate.conversation);
  if (
    !exactKeys(candidate.conversation, [
      'schemaVersion',
      'conversationId',
      'title',
      'project',
      'url',
      'attachments',
      'observedAt',
    ]) ||
    JSON.stringify(validated) !== JSON.stringify(candidate.conversation)
  ) {
    throw new Error('Invalid recovery metadata schema.');
  }
  if (
    basename(request.path) !==
    `chat-continuity-${safeArchiveFolderName('', validated.conversationId)}.recovery.v1.json`
  ) {
    throw new Error('Recovery export filename identity mismatch.');
  }
  if (candidate.messages.length > 1000) throw new Error('Recovery message count exceeds limit.');
  const seen = new Set<string>();
  let userMessages = 0,
    assistantMessages = 0,
    unfinishedMessages = 0;
  for (const raw of candidate.messages) {
    if (
      !isRecord(raw) ||
      !exactKeys(raw, ['messageId', 'role', 'content', 'revision', 'status', 'observedAt', 'contentSha256'])
    ) {
      throw new Error('Invalid recovery message schema.');
    }
    const message = raw as unknown as RecoveryMessage;
    if (
      !Number.isSafeInteger(message.revision) ||
      message.revision < 1 ||
      !HEX_SHA.test(message.contentSha256) ||
      seen.has(message.messageId)
    ) {
      throw new Error('Invalid recovery message revision or identity.');
    }
    seen.add(message.messageId);
    appendConversationObservation([], {
      conversationId: validated.conversationId,
      messageId: message.messageId,
      source: 'chatgpt-web',
      role: message.role,
      content: message.content,
      status: message.status,
      observedAt: message.observedAt,
    });
    if (createHash('sha256').update(message.content, 'utf8').digest('hex') !== message.contentSha256) {
      throw new Error('Recovery message digest mismatch.');
    }
    if (message.role === 'user') userMessages++;
    else assistantMessages++;
    if (message.status === 'streaming') unfinishedMessages++;
  }
  return {
    schemaVersion: 1,
    captureComplete: false,
    conversationId: validated.conversationId,
    title: validated.title,
    project: validated.project,
    messageCount: seen.size,
    userMessages,
    assistantMessages,
    unfinishedMessages,
    attachmentReferenceCount: validated.attachments.length,
    sha256: actual,
    importPerformed: false,
  };
}
