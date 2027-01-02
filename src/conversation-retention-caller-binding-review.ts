// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-caller-binding-review (OpenAI / GPT-6; self-reported)

export type CallerBindingReviewResult = {
  status: 'no-go' | 'claims-consistent-review-only';
  callerAuthenticated: false;
  authorizesMutation: false;
};

const deny = (): CallerBindingReviewResult => ({
  status: 'no-go',
  callerAuthenticated: false,
  authorizesMutation: false,
});

/** A one-shot review witness, not proof of an IPC client, owner, or OS access token. */
export class CallerBindingReview {
  private closed = false;
  private readonly sessionId: string;
  private readonly generation: number;
  private readonly clock: () => number;

  constructor(options: { sessionId: string; generation: number; clock?: () => number }) {
    if (
      !/^[a-f0-9]{32}$/.test(options.sessionId) ||
      !Number.isSafeInteger(options.generation) ||
      options.generation < 0
    ) {
      throw new TypeError('Invalid review witness configuration.');
    }
    this.sessionId = options.sessionId;
    this.generation = options.generation;
    this.clock = options.clock ?? Date.now;
  }

  close(): void {
    this.closed = true;
  }

  inspect(claims: unknown): CallerBindingReviewResult {
    if (this.closed) return deny();
    this.closed = true; // consume on first attempt, including failure
    if (!claims || typeof claims !== 'object' || Array.isArray(claims)) return deny();
    const item = claims as Record<string, unknown>;
    const keys = ['sessionId', 'nonce', 'generation', 'observedAtMs'];
    if (
      Object.keys(item).length !== keys.length ||
      keys.some((key) => !Object.prototype.hasOwnProperty.call(item, key)) ||
      item.sessionId !== this.sessionId ||
      typeof item.nonce !== 'string' ||
      !/^[a-f0-9]{48}$/.test(item.nonce) ||
      item.generation !== this.generation ||
      !Number.isSafeInteger(item.observedAtMs)
    ) {
      return deny();
    }
    const now = this.clock();
    if (
      !Number.isSafeInteger(now) ||
      (item.observedAtMs as number) > now ||
      now - (item.observedAtMs as number) > 500
    ) {
      return deny();
    }
    return {
      status: 'claims-consistent-review-only',
      callerAuthenticated: false,
      authorizesMutation: false,
    };
  }
}
