# Conversation Retention Slice 13 - Paired Host Credential Lifecycle

**UTC date:** 2026-11-16. **Model:** GPT-6 ChatGPT Web (exact variant not exposed). **Baseline:** `331a18d52c73c236a9288e955837ce9c411e4082`.

## Implementation
- `PairedNativeHost.create` loads a Windows DPAPI-protected pairing secret temporarily, checks version before/after load, and binds one host to that version.
- Every `receive` and owner-controlled `enableRecording` checks active credential generation; rotation or revocation closes the host and denies the command.
- `NativePairingVerifier` clones secret bytes into its own buffer and clears them at host shutdown. `NativeHostSession` shuts down on bad proof, framing errors and input EOF.
- Source-only change; no production secret, extension installation, native host registration or real conversation capture.

## Verification
- RED test before implementation: missing paired-host module.
- Four new synthetic key tests: pairing without secret output; active session invalidation on rotation; denial after revocation; missing key denial.
- **62/62 focused tests PASS** across 11 retention test files.
- `npm run build:code`, `npm run typecheck`, `npm run format:check`: PASS.

## Remaining risk
A rotate/revoke immediately after the per-request generation check can race the processing of that request. The next request fails closed, but a production-ready command lease or serialization mechanism is still required for strict mid-flight revocation. CurrentUser DPAPI is not a defense against compromise of the same Windows user. Full repository-wide `npm run check` is still uncertified.
