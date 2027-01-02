# Conversation Retention Slice 28 — Source-Only Owner Consent Administration

**UTC date:** 2026-11-16. **Model:** GPT-6 ChatGPT Web (exact variant not exposed). **Baseline:** `8c617b4bfbcbbef159876083de6cfc85519ebe8e`.

## Implementation

`OwnerGapConsentAdministration` is a local host-injected facade over the durable authority. The trusted host supplies fixed local root and `ownerCheck`; the user request cannot supply either. Authentication runs before request parsing or filesystem access. Allowed request shapes are strict `status`, `grant`, `revoke`, or `exclude` with a validated conversation ID. Missing or failing owner check denies. Corrupt storage and IO failures return sanitized unavailable. An explicit owner grant returns a new epoch; exclusions and revocation are durable.

No real OS owner check, CLI, MCP endpoint, network listener or production browser integration has been wired. This is a source-only interface tested with synthetic owner callbacks.

## Verification

Six deterministic tests cover denied/throwing owner check, strict schema, grant/revoke/exclusion persistence, in-flight writer serialization and corrupt-state fail-closed response.

## Remaining

Authenticate an actual owner identity independently, restrict command invocation, harden filesystem ownership/ACL, and ensure only the guarded factory is used by any eventual capture host. Recording remains OFF.
