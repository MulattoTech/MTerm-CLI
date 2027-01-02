# Conversation Retention Slice 04 — Local Metadata Intake

**Date:** 2026-11-16 UTC. **Model:** GPT-6 ChatGPT Web (exact variant not exposed). **Baseline:** `dfa1bdafdc2ddb6ffe73b4fa4f6110397d862bb7`.

## Scope
- New `src/conversation-retention-recorder.ts` validates an explicit user-supplied envelope (actual conversation ID, title, optional project, canonical HTTPS ChatGPT conversation URL, bounded attachment references, observed UTC timestamp).
- Writes immutable v1 `metadata.v1.json` locally alongside `events.v1.jsonl` and fsyncs it. Repeated identical envelopes are idempotent. Conflicting v1 metadata is rejected (a future versioned metadata revision design is required).
- Cross-checks observation and envelope conversation IDs before any writes. Actual attachment bytes are not downloaded or copied; references are untrusted labels only.
- No browser inspection, credentials, background service, MCP endpoint, network transfer, or production plugin modification.

## Evidence
- RED first: new module missing (`ERR_MODULE_NOT_FOUND`).
- TypeScript strict build initially failed on a possibly undefined URL segment; corrected and reran.
- `npm run build:code`: PASS.
- Combined 26 targeted synthetic tests: **26/26 PASS**.
- Previously broad `npm run check` had no final result; an `EPERM` rename was observed in its log from a registration fixture. Isolated `node --test tests/codex-budget-registration.test.mjs`: **11/11 PASS**, so the broad-suite issue is not reproduced alone; full-suite PASS remains unverified.
- Operator-only abandoned-lock recovery instructions saved under `H:\MTechLabs\ChatContinuity\design\ABANDONED_LOCK_RECOVERY.md`. No locks were deleted.

## Limitations
Canonical URL pattern deliberately accepts `https://chatgpt.com/c/ID` and `https://chatgpt.com/g-PROJECT/c/ID`; no redirects or alternate hostnames. Immutable metadata cannot yet accommodate legitimate title/project/attachment changes. No authenticated local recorder service or capture component exists, and no real conversations were captured.
