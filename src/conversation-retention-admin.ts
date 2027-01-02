// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-owner-status (OpenAI / GPT-6; self-reported)
import { PairingLockRecovery } from './conversation-retention-lock.js';
import { PairingSecretStore } from './conversation-retention-secret.js';

export type OwnerStatusResult =
  | { ok: false; error: 'unauthorized' | 'invalid_request' }
  | {
      ok: true;
      credential: 'active' | 'revoked' | 'missing' | 'unknown';
      generation?: number;
      lock: 'absent' | 'owner_alive' | 'orphaned' | 'unknown';
    };

/**
 * Source-only local-owner diagnostic facade. Never register this with the browser
 * or expose ownerCheck to remote requests. No secrets, paths, PIDs or lock tokens return.
 */
export class OwnerConversationStatus {
  private readonly lock: PairingLockRecovery;

  constructor(
    private readonly options: {
      /** Pinned by trusted local host configuration, never request input. */
      localRoot: string;
      store: PairingSecretStore;
      ownerCheck: () => boolean | Promise<boolean>;
    },
  ) {
    this.lock = new PairingLockRecovery(options.localRoot);
  }

  async execute(request: unknown): Promise<OwnerStatusResult> {
    // Check authorization BEFORE validation and filesystem access to avoid an oracle.
    let owner = false;
    try {
      owner = (await this.options.ownerCheck()) === true;
    } catch {
      owner = false;
    }
    if (!owner) return { ok: false, error: 'unauthorized' };
    if (
      !request ||
      typeof request !== 'object' ||
      Array.isArray(request) ||
      Object.keys(request).length !== 1 ||
      (request as { type?: unknown }).type !== 'status'
    ) {
      return { ok: false, error: 'invalid_request' };
    }

    let credential: 'active' | 'revoked' | 'missing' | 'unknown' = 'unknown';
    let generation: number | undefined;
    try {
      const current = await this.options.store.inspectState();
      credential = current.state;
      generation = current.generation;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') credential = 'missing';
    }
    let lock: 'absent' | 'owner_alive' | 'orphaned' | 'unknown' = 'unknown';
    try {
      lock = (await this.lock.inspect()).status;
    } catch {
      // Lock errors are redacted; never expose paths, PID or raw filesystem diagnostics.
    }
    return generation === undefined
      ? { ok: true, credential, lock }
      : { ok: true, credential, generation, lock };
  }
}
