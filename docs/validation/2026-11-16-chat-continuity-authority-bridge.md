# Conversation Retention Slice 26 — Durable Authority Bridge Integration

**UTC date:** 2026-11-16. **Model:** GPT-6 ChatGPT Web (exact variant not exposed). **Baseline:** `3ce3e1ec3c5ece58b32e6d9d5c0d7eeab6b5ee10`.

## Implementation

The synthetic `OptInCoverageGapBridge` now optionally accepts `DurableGapAuthority`. In guarded mode, implicit `enable()` throws; an explicit `arm(epoch)` validates a separately issued grant. Every journal append, including retry, runs inside the authority's cross-process lock and epoch check. `disable()` persists revocation and `excludeConversation(id)` persists exclusion after awaiting local in-flight work. Epochs rotate, preventing stale bridges from making more durable writes.

The unguarded bridge remains for existing synthetic tests only. It must not be used in production.

## Verification

Four new integration tests cover default denial, restart with revoked epoch, durable exclusion and competing bridge instances. Focused authority/bridge: 18/18 PASS.

## Remaining

An authenticated owner-only grant/revoke interface, mandatory authority enforcement in any production wiring, and OS ACL/adversarial path validation must precede deployment. No browser capture, real transcripts or network synchronization were enabled.
