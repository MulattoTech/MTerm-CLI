// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-recovery-packet (OpenAI / GPT-6; self-reported)
import {
  replayConversationMetadata,
  type ValidatedConversationEnvelope,
} from './conversation-retention-recorder.js';
import { replayStoredConversation } from './conversation-retention-store.js';
import type { ConversationRecord } from './conversation-retention.js';

const MAX_PACKET_BYTES = 256 * 1024;
export interface RecoveryMessage {
  messageId: string;
  role: 'user' | 'assistant';
  content: string;
  revision: number;
  status: 'streaming' | 'final';
  observedAt: string;
  contentSha256: string;
}
export interface LocalRecoveryPacket {
  schemaVersion: 1;
  integrity: 'local-journal-replayed';
  captureComplete: false;
  conversation: ValidatedConversationEnvelope;
  messages: RecoveryMessage[];
}

/** Local-only, bounded snapshot from independently validated journals; never fetches chat history. */
export async function buildLocalRecoveryPacket(
  root: string,
  conversationId: string,
): Promise<LocalRecoveryPacket> {
  const metadata = await replayConversationMetadata(root, conversationId);
  if (metadata.revisions.length === 0) throw new Error('Missing conversation metadata.');
  const events = await replayStoredConversation({ root, title: '', conversationId });
  if (events.records.length === 0) throw new Error('Empty conversation journal.');
  const latest = new Map<string, ConversationRecord>();
  for (const event of events.records) latest.set(event.messageKey, event);
  const messages = [...latest.values()].map((event) => ({
    messageId: event.messageId,
    role: event.role,
    content: event.content,
    revision: event.revision,
    status: event.status,
    observedAt: event.observedAt,
    contentSha256: event.contentSha256,
  }));
  const { revision: _revision, digest: _digest, ...conversation } = metadata.revisions.at(-1)!;
  const packet: LocalRecoveryPacket = {
    schemaVersion: 1,
    integrity: 'local-journal-replayed',
    captureComplete: false,
    conversation,
    messages,
  };
  if (Buffer.byteLength(JSON.stringify(packet), 'utf8') > MAX_PACKET_BYTES) {
    throw new Error('Recovery packet exceeds configured size limit.');
  }
  return packet;
}
