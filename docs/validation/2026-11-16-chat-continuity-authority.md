# Conversation Retention Slice 25 — Durable Synthetic Gap Authority

**UTC date:** 2026-11-16. **Model:** GPT-6 ChatGPT Web (exact variant not exposed). **Baseline:** `a678fbb53829cce124a256465fdd7c70be8bcf7b`.

## Implementation

`DurableGapAuthority` is an isolated, source-only interprocess consent gate. Missing or corrupt state denies writes. Explicit `grant()` provides a new epoch; `revoke()` and `exclude(conversationId)` persist changes and rotate epochs. Exclusions survive explicit re-grant. `withAuthorizedWrite(epoch, id, callback)` holds the same filesystem lock across authorization validation and the entire callback, so revocation cannot finish while an already-authorized writer remains active. A stale epoch cannot initiate a new write.

The state uses bounded strict JSON and a temporary fsync/rename under the existing conservative journal lock. No code initializes this gate as enabled, and it has no browser-facing or production integration.

## Validation

Six deterministic tests cover initial denial, restart persistence, epoch invalidation, durable exclusion, concurrent revoke/write, concurrent opt-out/write, and corrupt state denial.

## Remaining

Bridge integration, authenticated owner-grant UI, OS ACLs and adversarial filesystem threat modeling remain. The caller's callback must include the whole durable write; direct journal calls bypass this new gate. No real browser capture or extension deployment.
