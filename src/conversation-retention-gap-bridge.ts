// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-gap-bridge (OpenAI / GPT-6; self-reported)
import { DurableGapAuthority } from './conversation-retention-authority.js';
import { LocalCoverageGapJournal } from './conversation-retention-gap-store.js';
import { SyntheticTabLifecycle } from './conversation-retention-tab-lifecycle.js';

/**
 * Explicit owner-invoked synthetic lifecycle drain. Never called on browser
 * startup. Only sanitized coverage gaps are persisted, not message records.
 */
export class OptInCoverageGapBridge {
  private flushing = false;
  private stopRequested = false;
  private inFlight: Promise<{ persisted: number; pending: number }> | undefined;
  private epoch: string | undefined;

  constructor(
    private readonly lifecycle: SyntheticTabLifecycle,
    private readonly journal: LocalCoverageGapJournal,
    private readonly authority?: DurableGapAuthority,
  ) {}

  /** Only bridge-owned asynchronous privacy transitions establish a write barrier. */
  async disable(): Promise<void> {
    this.stopRequested = true;
    try {
      await this.inFlight;
    } catch {
      // A failed append still finishes before the privacy transition completes.
    }
    if (this.authority) await this.authority.revoke();
    this.epoch = undefined;
    this.lifecycle.disable();
  }

  async excludeConversation(conversationId: string): Promise<void> {
    this.stopRequested = true;
    try {
      await this.inFlight;
    } catch {
      // Do not let an append failure prevent the opt-out transition.
    }
    if (this.authority) await this.authority.exclude(conversationId);
    this.epoch = undefined;
    this.lifecycle.excludeConversation(conversationId);
    this.stopRequested = false;
  }

  enable(): void {
    if (this.authority) throw new Error('Durable authority requires explicit arm(epoch).');
    if (this.inFlight) throw new Error('Cannot enable while a gap flush is in progress.');
    this.lifecycle.enable();
    this.stopRequested = false;
  }

  /** Source-only explicit arming; caller must obtain epoch from an owner-authorized grant. */
  async arm(epoch: string): Promise<void> {
    if (!this.authority) throw new Error('No durable authority configured.');
    if (this.inFlight) throw new Error('Cannot arm while a gap flush is in progress.');
    await this.authority.withAuthorizedWrite(epoch, null, async () => undefined);
    this.epoch = epoch;
    this.lifecycle.enable();
    this.stopRequested = false;
  }

  flush(): Promise<{ persisted: number; pending: number }> {
    if (this.flushing) throw new Error('Coverage journal flush already in progress.');
    if (this.authority && !this.epoch) return Promise.reject(new Error('Durable gap authority not armed.'));
    if (this.stopRequested || !this.lifecycle.isPersistenceAllowed(null))
      return Promise.resolve({ persisted: 0, pending: this.lifecycle.coverageGaps().length });
    this.flushing = true;
    const task = this.flushUnlocked();
    this.inFlight = task;
    void task
      .finally(() => {
        this.flushing = false;
        this.inFlight = undefined;
      })
      .catch(() => {});
    return task;
  }

  private async flushUnlocked(): Promise<{ persisted: number; pending: number }> {
    let persisted = 0;
    for (;;) {
      if (this.stopRequested) break;
      const first = this.lifecycle.coverageGaps()[0];
      if (!first) break;
      if (!this.lifecycle.isPersistenceAllowed(first.conversationId)) break;
      if (this.authority) {
        const epoch = this.epoch;
        if (!epoch) throw new Error('Durable gap authority not armed.');
        await this.authority.withAuthorizedWrite(epoch, first.conversationId, () =>
          this.journal.append(first),
        );
      } else {
        await this.journal.append(first);
      }
      this.lifecycle.acknowledgeGap(first);
      persisted++;
    }
    return { persisted, pending: this.lifecycle.coverageGaps().length };
  }
}
