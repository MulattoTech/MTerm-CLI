// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-tab-lifecycle (OpenAI / GPT-6; self-reported)
import { randomUUID } from 'node:crypto';
import { OptInBrowserObserver, type SyntheticDomView } from './conversation-retention-browser-adapter.js';
import type { ConversationRecord } from './conversation-retention.js';

type GapReason = 'navigation' | 'identity_unavailable' | 'not_visible' | 'tab_closed' | 'invalid_snapshot';
export type CoverageGap = {
  eventId: string;
  tabId: string;
  conversationId: string | null;
  reason: GapReason;
  observedAt: string;
};
type TabState = { conversationId: string | null; url: string; version: number };

function conversationId(url: string): string | null {
  try {
    const parsed = new URL(url);
    if (
      parsed.origin !== 'https://chatgpt.com' ||
      parsed.search ||
      parsed.hash ||
      parsed.username ||
      parsed.password ||
      parsed.port ||
      parsed.href !== url
    )
      return null;
    const parts = parsed.pathname.split('/').filter(Boolean);
    const expected =
      (parts.length === 2 && parts[0] === 'c') ||
      (parts.length === 3 && /^g-[a-z0-9-]+$/.test(parts[0] ?? '') && parts[1] === 'c');
    const id = parts.at(-1) ?? '';
    return expected && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(id) ? id : null;
  } catch {
    return null;
  }
}

export class SyntheticTabLifecycle {
  private readonly observer = new OptInBrowserObserver();
  private readonly tabs = new Map<string, TabState>();
  private readonly gaps: CoverageGap[] = [];
  private readonly excluded = new Set<string>();
  private enabled = false;

  enable(): void {
    this.enabled = true;
    this.observer.enable();
  }
  disable(): void {
    this.enabled = false;
    this.observer.disable();
    this.gaps.length = 0;
  }
  excludeConversation(id: string): void {
    this.excluded.add(id);
    this.observer.excludeConversation(id);
    for (let index = this.gaps.length - 1; index >= 0; index--)
      if (this.gaps[index]?.conversationId === id) this.gaps.splice(index, 1);
  }
  allowConversation(id: string): void {
    this.excluded.delete(id);
    this.observer.allowConversation(id);
  }

  navigate(tabId: string, url: string, observedAt: string): number {
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(tabId)) throw new TypeError('Invalid tab identity.');
    const previous = this.tabs.get(tabId);
    const nextId = conversationId(url);
    const version = (previous?.version ?? 0) + 1;
    if (this.enabled && previous?.conversationId && previous.conversationId !== nextId)
      this.gap(tabId, previous.conversationId, 'navigation', observedAt);
    this.tabs.set(tabId, { conversationId: nextId, url, version });
    if (this.enabled && !nextId) this.gap(tabId, null, 'identity_unavailable', observedAt);
    return version;
  }

  poll(
    tabId: string,
    version: number,
    readDom: () => SyntheticDomView,
    observedAt: string,
  ): {
    outcome: 'disabled' | 'unavailable' | 'stale' | 'excluded' | 'observed';
    appended: ConversationRecord[];
  } {
    if (!this.enabled) return { outcome: 'disabled', appended: [] };
    const tab = this.tabs.get(tabId);
    if (!tab || !tab.conversationId) return { outcome: 'unavailable', appended: [] };
    if (version !== tab.version) return { outcome: 'stale', appended: [] };
    try {
      const result = this.observer.capture(tab.conversationId, () => {
        const dom = readDom();
        if (!this.enabled || this.tabs.get(tabId)?.version !== version)
          throw new Error('Navigation changed during observation.');
        if (dom.url !== tab.url) throw new TypeError('URL changed during observation.');
        return dom;
      });
      if (!this.enabled || this.tabs.get(tabId)?.version !== version)
        return { outcome: 'stale', appended: [] };
      return {
        outcome: result.outcome === 'observed' ? 'observed' : result.outcome,
        appended: result.appended,
      };
    } catch {
      if (!this.enabled || this.tabs.get(tabId)?.version !== version)
        return { outcome: 'stale', appended: [] };
      this.gap(tabId, tab.conversationId, 'invalid_snapshot', observedAt);
      return { outcome: 'unavailable', appended: [] };
    }
  }

  notVisible(tabId: string, observedAt: string): void {
    if (this.enabled)
      this.gap(tabId, this.tabs.get(tabId)?.conversationId ?? null, 'not_visible', observedAt);
  }

  close(tabId: string, observedAt: string): void {
    const prior = this.tabs.get(tabId);
    if (this.enabled && prior) this.gap(tabId, prior.conversationId, 'tab_closed', observedAt);
    this.tabs.delete(tabId);
  }

  coverageGaps(): readonly CoverageGap[] {
    return this.gaps.map((gap) => ({ ...gap }));
  }

  isPersistenceAllowed(id: string | null): boolean {
    return this.enabled && (id === null || !this.excluded.has(id));
  }

  acknowledgeGap(expected: CoverageGap): void {
    if (JSON.stringify(this.gaps[0]) !== JSON.stringify(expected))
      throw new Error('Coverage gap changed before acknowledgment.');
    this.gaps.shift();
  }

  private gap(tabId: string, id: string | null, reason: GapReason, observedAt: string): void {
    if (!this.isPersistenceAllowed(id)) return;
    if (!/^\d{4}-\d{2}-\d{2}T.*Z$/.test(observedAt) || !Number.isFinite(Date.parse(observedAt)))
      throw new TypeError('Invalid gap timestamp.');
    this.gaps.push({ eventId: randomUUID(), tabId, conversationId: id, reason, observedAt });
    if (this.gaps.length > 1000) this.gaps.shift();
  }
}
