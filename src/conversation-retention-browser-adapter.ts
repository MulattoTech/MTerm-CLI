// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-browser-adapter (OpenAI / GPT-6; self-reported)
import { appendConversationObservation, type ConversationRecord } from './conversation-retention.js';
import { normalizeVisibleConversationSnapshot } from './conversation-retention-browser-normalizer.js';

export type SyntheticDomNode = {
  tag: string;
  stableId?: string;
  role?: string;
  text?: string;
  streaming?: boolean;
  hidden?: boolean;
};
export type SyntheticDomView = {
  url: string;
  conversationId: string;
  title: string;
  project: string | null;
  observedAt: string;
  nodes: SyntheticDomNode[];
};

export class OptInBrowserObserver {
  private enabled = false;
  private epoch = 0;
  private readonly excluded = new Set<string>();
  private records: ConversationRecord[] = [];

  enable(): void {
    this.epoch++;
    this.enabled = true;
  }

  disable(): void {
    this.epoch++;
    this.enabled = false;
    this.records = []; // no in-memory history retained after disable
  }

  excludeConversation(conversationId: string): void {
    this.epoch++;
    this.excluded.add(conversationId);
    this.records = this.records.filter((record) => record.conversationId !== conversationId);
  }

  allowConversation(conversationId: string): void {
    this.epoch++;
    this.excluded.delete(conversationId);
  }

  /**
   * Invokes readDom only after enable and non-exclusion. Synthetic contract only:
   * real DOM querying, permission consent and visibility proof belong to a future extension.
   */
  capture(
    conversationId: string,
    readDom: () => SyntheticDomView,
  ): {
    outcome: 'disabled' | 'excluded' | 'observed';
    appended: ConversationRecord[];
  } {
    if (!this.enabled) return { outcome: 'disabled', appended: [] };
    if (this.excluded.has(conversationId)) return { outcome: 'excluded', appended: [] };
    const epoch = this.epoch;
    const dom = readDom();
    if (!this.enabled || epoch !== this.epoch || this.excluded.has(conversationId))
      return { outcome: this.enabled ? 'excluded' : 'disabled', appended: [] };
    if (dom.conversationId !== conversationId || !Array.isArray(dom.nodes) || dom.nodes.length > 500)
      throw new TypeError('Invalid synthetic DOM identity or count.');
    const messages = dom.nodes
      .filter((node) => node.tag === 'article' && node.hidden === false)
      .map((node) => {
        if (
          !node.stableId ||
          !node.role ||
          typeof node.text !== 'string' ||
          typeof node.streaming !== 'boolean'
        )
          throw new TypeError('Visible article missing stable identity or content.');
        return {
          id: node.stableId,
          role: node.role,
          text: node.text,
          streaming: node.streaming,
          visible: true,
        };
      });
    const normalized = normalizeVisibleConversationSnapshot({
      url: dom.url,
      conversationId: dom.conversationId,
      title: dom.title,
      project: dom.project,
      observedAt: dom.observedAt,
      messages,
    });
    const appended: ConversationRecord[] = [];
    let next = this.records;
    for (const observation of normalized.observations) {
      const result = appendConversationObservation(next, observation);
      next = result.records;
      if (result.event) appended.push(result.event);
    }
    if (!this.enabled || epoch !== this.epoch || this.excluded.has(conversationId))
      return { outcome: this.enabled ? 'excluded' : 'disabled', appended: [] };
    this.records = next; // one atomic in-memory commit after full validation
    return { outcome: 'observed', appended };
  }
}
