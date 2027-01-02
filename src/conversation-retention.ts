// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity (OpenAI / GPT-6; self-reported)
import { createHash } from 'node:crypto';

export const CONVERSATION_RECORD_SCHEMA_VERSION = 1 as const;
export const MAX_CONVERSATION_CONTENT_BYTES = 1_048_576;

export type ConversationRole = 'user' | 'assistant';
export type ConversationStatus = 'streaming' | 'final';

export interface ConversationObservation {
  conversationId: string;
  messageId: string;
  source: 'chatgpt-web';
  role: ConversationRole;
  content: string;
  status: ConversationStatus;
  observedAt: string;
}

export interface ConversationRecord extends ConversationObservation {
  schemaVersion: typeof CONVERSATION_RECORD_SCHEMA_VERSION;
  messageKey: string;
  revision: number;
  contentSha256: string;
}

export type ObservationOutcome = 'appended' | 'duplicate' | 'stale';

export interface ObservationResult {
  outcome: ObservationOutcome;
  records: ConversationRecord[];
  event?: ConversationRecord;
}

function sha256(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

function assertIdentifier(value: string, field: string): void {
  if (
    typeof value !== 'string' ||
    !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value) ||
    value === '.' ||
    value === '..'
  ) {
    throw new TypeError(field + ' must be a bounded, stable, safe source identifier.');
  }
}

export function conversationMessageKey(conversationId: string, messageId: string): string {
  assertIdentifier(conversationId, 'conversationId');
  assertIdentifier(messageId, 'messageId');
  return sha256(conversationId + '\u0000' + messageId);
}

function validateObservation(observation: ConversationObservation): void {
  if (!observation || typeof observation !== 'object') {
    throw new TypeError('A conversation observation object is required.');
  }
  conversationMessageKey(observation.conversationId, observation.messageId);
  if (observation.source !== 'chatgpt-web') {
    throw new TypeError('Unsupported conversation source.');
  }
  if (observation.role !== 'user' && observation.role !== 'assistant') {
    throw new TypeError('Unsupported message role.');
  }
  if (observation.status !== 'streaming' && observation.status !== 'final') {
    throw new TypeError('Unsupported message status.');
  }
  if (
    typeof observation.content !== 'string' ||
    Buffer.byteLength(observation.content, 'utf8') > MAX_CONVERSATION_CONTENT_BYTES
  ) {
    throw new TypeError('Message content must fit the configured UTF-8 byte limit.');
  }
  if (
    typeof observation.observedAt !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(observation.observedAt) ||
    !Number.isFinite(Date.parse(observation.observedAt)) ||
    new Date(observation.observedAt).toISOString() !== observation.observedAt
  ) {
    throw new TypeError('observedAt must be a valid UTC timestamp with milliseconds.');
  }
}

/**
 * Pure in-memory reducer for append-only capture records.
 * The later persistence adapter must reload retained records after a restart;
 * this function does not claim filesystem durability or complete chat coverage.
 */
export function appendConversationObservation(
  records: readonly ConversationRecord[],
  observation: ConversationObservation,
): ObservationResult {
  validateObservation(observation);
  const messageKey = conversationMessageKey(observation.conversationId, observation.messageId);
  const newest = records
    .filter((record) => record.messageKey === messageKey)
    .reduce<ConversationRecord | undefined>(
      (current, record) => (!current || record.revision > current.revision ? record : current),
      undefined,
    );
  const preserved = [...records];
  const contentSha256 = sha256(observation.content);

  if (newest?.status === 'final' && observation.status === 'streaming') {
    return { outcome: 'stale', records: preserved };
  }
  if (
    newest &&
    newest.contentSha256 === contentSha256 &&
    newest.status === observation.status &&
    newest.role === observation.role
  ) {
    return { outcome: 'duplicate', records: preserved };
  }

  const event: ConversationRecord = {
    ...observation,
    schemaVersion: CONVERSATION_RECORD_SCHEMA_VERSION,
    messageKey,
    revision: (newest?.revision ?? 0) + 1,
    contentSha256,
  };
  return { outcome: 'appended', records: [...preserved, event], event };
}

/** Deterministic safe folder segment; never use user titles as an executable path. */
export function safeArchiveFolderName(title: string, conversationId: string): string {
  assertIdentifier(conversationId, 'conversationId');
  if (typeof title !== 'string') throw new TypeError('title must be a string.');
  const base = title
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 77)
    .replace(/-+$/g, '');
  const reserved = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/;
  const prefix = !base || reserved.test(base) ? 'conversation' : base;
  return prefix + '-' + sha256(conversationId).slice(0, 12);
}
