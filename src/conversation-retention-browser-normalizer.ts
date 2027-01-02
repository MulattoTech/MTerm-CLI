// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-browser-normalizer (OpenAI / GPT-6; self-reported)
import { appendConversationObservation, type ConversationObservation } from './conversation-retention.js';
import {
  validateConversationEnvelope,
  type ValidatedConversationEnvelope,
} from './conversation-retention-recorder.js';

type VisibleMessage = {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  streaming: boolean;
  visible: true;
};
type VisibleSnapshot = {
  url: string;
  conversationId: string;
  title: string;
  project: string | null;
  observedAt: string;
  messages: VisibleMessage[];
};

function exactKeys(value: unknown, names: readonly string[]): boolean {
  return (
    !!value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.keys(value).length === names.length &&
    Object.keys(value).every((key) => names.includes(key))
  );
}

/**
 * Accept only explicit visible-text observations, never arbitrary HTML, hidden
 * DOM attributes, page scripts, cookies, prompts in form inputs or network data.
 * The extension adapter must independently establish visibility and stable IDs.
 */
export function normalizeVisibleConversationSnapshot(snapshot: unknown): {
  envelope: ValidatedConversationEnvelope;
  observations: ConversationObservation[];
  provenance: 'visible-dom-snapshot/v1';
} {
  if (!exactKeys(snapshot, ['url', 'conversationId', 'title', 'project', 'observedAt', 'messages']))
    throw new TypeError('Unsupported browser snapshot fields.');
  const raw = snapshot as VisibleSnapshot;
  if (!Array.isArray(raw.messages) || raw.messages.length > 500)
    throw new TypeError('Invalid visible message count.');
  const envelope = validateConversationEnvelope({
    url: raw.url,
    conversationId: raw.conversationId,
    title: raw.title,
    project: raw.project,
    observedAt: raw.observedAt,
    attachments: [], // no DOM-derived attachment payloads in this slice
  });
  const seen = new Map<string, ConversationObservation>();
  const observations: ConversationObservation[] = [];
  for (const message of raw.messages) {
    if (
      !exactKeys(message, ['id', 'role', 'text', 'streaming', 'visible']) ||
      message.visible !== true ||
      typeof message.streaming !== 'boolean' ||
      typeof message.text !== 'string' ||
      (message.role !== 'user' && message.role !== 'assistant') ||
      (message.role === 'user' && message.streaming)
    )
      throw new TypeError('Unsupported or non-visible browser message.');
    const observation: ConversationObservation = {
      conversationId: envelope.conversationId,
      messageId: message.id,
      source: 'chatgpt-web',
      role: message.role,
      content: message.text,
      status: message.streaming ? 'streaming' : 'final',
      observedAt: envelope.observedAt,
    };
    appendConversationObservation([], observation); // strict preflight validation
    const previous = seen.get(message.id);
    if (previous) {
      if (
        previous.role !== observation.role ||
        previous.content !== observation.content ||
        previous.status !== observation.status
      )
        throw new TypeError('Conflicting duplicate visible message identity.');
      continue;
    }
    seen.set(message.id, observation);
    observations.push(observation);
  }
  return { envelope, observations, provenance: 'visible-dom-snapshot/v1' };
}
