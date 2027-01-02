// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-ingest-gate (OpenAI / GPT-6; self-reported)
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { safeArchiveFolderName, type ConversationObservation } from './conversation-retention.js';
import {
  recordLocalConversationObservation,
  type ConversationEnvelope,
} from './conversation-retention-recorder.js';
import type { StoreAppend } from './conversation-retention-store.js';

export interface IngestRequest {
  session: string;
  nonce: string;
  origin: string;
  envelope: ConversationEnvelope;
  observation: ConversationObservation;
}

/**
 * In-process policy object, disabled by default. Not a network endpoint.
 * Clock and root are host-owned; no transport may bypass this gate.
 */
export class LocalRecorderGate {
  private enabled = false;
  private session: string | undefined;
  private expiresAt = 0;
  private lastClock: number | undefined;
  private used = new Set<string>();
  private optedOut = new Set<string>();

  constructor(
    private readonly localRoot: string,
    private readonly clock: () => number = Date.now,
  ) {}

  /** An invalid or backward clock reading permanently revokes the current session. */
  private checkedClock(): number | undefined {
    const now = this.clock();
    if (!Number.isFinite(now) || (this.lastClock !== undefined && now < this.lastClock)) {
      this.session = undefined;
      this.expiresAt = 0;
      return undefined;
    }
    this.lastClock = now;
    return now;
  }

  /** Read-only status mirrors the same expiry boundary enforced by submit(). */
  get sessionActive(): boolean {
    if (!this.enabled || this.session === undefined) return false;
    const now = this.checkedClock();
    return now !== undefined && now < this.expiresAt;
  }

  enable(): void {
    this.enabled = true;
  }

  disable(): void {
    this.enabled = false;
    this.session = undefined;
    this.used.clear();
    this.lastClock = undefined;
  }

  optOut(conversationId: string): void {
    safeArchiveFolderName('', conversationId);
    this.optedOut.add(conversationId);
  }

  optIn(conversationId: string): void {
    safeArchiveFolderName('', conversationId);
    this.optedOut.delete(conversationId);
  }

  issueSession(options: { durationMs: number }): string {
    if (
      !Number.isSafeInteger(options.durationMs) ||
      options.durationMs < 1000 ||
      options.durationMs > 5 * 60 * 1000
    ) {
      throw new TypeError('Invalid recorder session duration.');
    }
    const now = this.checkedClock();
    if (now === undefined || !Number.isSafeInteger(now + options.durationMs)) {
      this.session = undefined;
      throw new TypeError('Invalid recorder session clock.');
    }
    this.session = randomBytes(32).toString('hex');
    this.expiresAt = now + options.durationMs;
    this.used.clear();
    return this.session;
  }

  async submit(request: IngestRequest): Promise<StoreAppend> {
    if (!this.enabled) throw new Error('Recorder disabled.');
    if (request.origin !== 'https://chatgpt.com') throw new Error('Recorder origin rejected.');
    const supplied = Buffer.from(request.session ?? '', 'utf8');
    const expected = Buffer.from(this.session ?? '', 'utf8');
    if (!this.session || supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
      throw new Error('Invalid recorder session.');
    }
    const now = this.checkedClock();
    if (now === undefined || now >= this.expiresAt) throw new Error('Recorder session expired.');
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/.test(request.nonce)) {
      throw new TypeError('Invalid recorder nonce.');
    }
    if (this.optedOut.has(request.envelope.conversationId)) throw new Error('Conversation opted out.');
    if (this.used.has(request.nonce)) throw new Error('Recorder replay nonce denied.');
    if (this.used.size >= 10000) throw new Error('Recorder nonce budget exhausted; renew session.');
    this.used.add(request.nonce); // fail closed if downstream persistence fails
    return recordLocalConversationObservation(this.localRoot, request.envelope, request.observation);
  }
}
