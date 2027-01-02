# Conversation Retention Slice 30 — Consent Path and Link Hardening

**UTC date:** 2026-11-16. **Model:** GPT-6 ChatGPT Web (exact variant not exposed). **Baseline:** `ebd94fd4039088715ca42198f42832855cde20c3`.

## Implementation

`DurableGapAuthority` now rejects a consent file with more than one hard link and checks every existing ancestor directory of the chosen local authority root for symbolic links/junctions or non-directory targets, before and after root creation. The durable journal lock, versioned consent payload and atomic write pattern remain in place.

## Verification

Four new disposable filesystem tests cover hard-linked consent, symlink/junction root, nested linked ancestor and non-file or corrupt consent. Initial tests exposed missing hardlink and nested ancestor rejections. After the fix, four new tests plus twelve authority/factory regressions pass.

## Limits

This is pathname-based validation; it does not eliminate time-of-check/time-of-use races against another local process with permission to rename directories. Windows ACLs were not changed or independently certified. No production services or recording were activated.
