# Conversation Retention Slice 22 - Durable Sanitized Coverage-Gap Journal

**UTC date:** 2026-11-16. **Model:** GPT-6 ChatGPT Web (exact variant not exposed). **Baseline:** `40606236f72a3bcf3c274c4d414b47ce83979740`.

## Implementation
- `LocalCoverageGapJournal` writes append-only `coverage-gaps/gaps.v1.jsonl` under an explicitly supplied local root and existing exclusive journal lock.
- Only bounded tab ID, conversation ID or null, enumerated gap reason and canonical UTC timestamp are accepted. No message text, URL, credentials or arbitrary fields.
- SHA-256 chain with sequence and previous digest detects modified complete frames. An incomplete final frame is truncated after complete-frame verification.
- Writes are fsynced and bounded at 2 MiB and 10,000 events. Replay resumes across fresh instances.

## Verification
Initial compile found a TypeScript literal-type mismatch (fixed before tests). Five synthetic tests pass for restart replay, torn-tail repair, complete-frame tampering, unexpected-field denial and byte caps.

## Limits
The journal is not yet wired to a real browser or the synthetic lifecycle controller. Local identifiers are still potentially personal metadata. Filesystem path and link races need deployment-specific hardening; recording stays off.
