// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-consent-admin (OpenAI / GPT-6; self-reported)
import { DurableGapAuthority } from './conversation-retention-authority.js';

type Request =
  { type: 'status' } | { type: 'grant' } | { type: 'revoke' } | { type: 'exclude'; conversationId: string };

export type ConsentAdminResult =
  | { ok: false; error: 'unauthorized' | 'invalid_request' | 'unavailable' }
  | { ok: true; enabled: boolean; exclusions: number }
  | { ok: true; epoch: string }
  | { ok: true };

function parseRequest(value: unknown): Request | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  if (raw.type === 'exclude') {
    if (
      Object.keys(raw).sort().join(',') !== 'conversationId,type' ||
      typeof raw.conversationId !== 'string' ||
      !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(raw.conversationId)
    )
      return null;
    return { type: 'exclude', conversationId: raw.conversationId };
  }
  if (
    Object.keys(raw).join(',') !== 'type' ||
    (raw.type !== 'status' && raw.type !== 'grant' && raw.type !== 'revoke')
  )
    return null;
  return { type: raw.type };
}

/**
 * Source-only owner-administration facade. The trusted host alone supplies
 * ownerCheck and root; never export an ownerCheck through remote MCP requests.
 * No runtime host or interactive owner grant is wired in this slice.
 */
export class OwnerGapConsentAdministration {
  private readonly authority: DurableGapAuthority;

  constructor(
    private readonly options: {
      localRoot: string;
      ownerCheck: () => boolean | Promise<boolean>;
    },
  ) {
    this.authority = new DurableGapAuthority(options.localRoot);
  }

  async execute(request: unknown): Promise<ConsentAdminResult> {
    // Authentication precedes request parsing and filesystem access.
    let allowed = false;
    try {
      allowed = (await this.options.ownerCheck()) === true;
    } catch {
      allowed = false;
    }
    if (!allowed) return { ok: false, error: 'unauthorized' };
    const parsed = parseRequest(request);
    if (!parsed) return { ok: false, error: 'invalid_request' };
    try {
      switch (parsed.type) {
        case 'status': {
          const state = await this.authority.snapshot();
          return { ok: true, enabled: state?.enabled ?? false, exclusions: state?.excluded.length ?? 0 };
        }
        case 'grant':
          return { ok: true, epoch: await this.authority.grant() };
        case 'revoke':
          await this.authority.revoke();
          return { ok: true };
        case 'exclude':
          await this.authority.exclude(parsed.conversationId);
          return { ok: true };
      }
    } catch {
      // No OS, path, state or credential details are returned to callers.
      return { ok: false, error: 'unavailable' };
    }
  }
}
