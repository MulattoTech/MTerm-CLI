# Conversation Retention Slice 29 — Read-Only Windows Consent Status Boundary

**UTC date:** 2026-11-16. **Model:** GPT-6 ChatGPT Web (exact variant not exposed). **Baseline:** `fbcbc6f644a4d8764f14a1ca5ccdbd81d48a3d93`.

## Implementation

The existing source-only owner command module now provides `runOwnerGapConsentStatus`. It accepts exactly `status`, uses a trusted configured root and pinned SID file, denies non-Windows or mismatched identity, and returns only enabled/exclusion-count metadata. It exposes no grant/revoke/exclude operation, no bearer epoch and no request-controlled paths. There is no new installed CLI, MCP endpoint or browser integration.

## Validation and limits

Deterministic child-process tests verify argument denial, missing/mismatched SID, matching Windows SID read-only status and corrupt consent fail-closed. A symbolic-link fixture may fail with Windows EPERM; when it does, its link-specific assertion is explicitly unverified. SID equality is not process attestation and cannot authorize consent mutations by itself.

No real conversation capture or production consent changed.
