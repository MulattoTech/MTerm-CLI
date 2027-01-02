# Conversation Retention Slice 14 - Credential/Command Lease

**UTC date:** 2026-11-16. **Model:** GPT-6 ChatGPT Web (exact variant not exposed). **Baseline:** `d88956980204c8982f743442337e271481da2aa4`.

## Implementation
- `PairingSecretStore.withActiveGeneration` acquires the existing exclusive credential mutation lock, validates the active generation, and awaits one bounded native command while holding the lock.
- `PairedNativeHost.receive` and `enableRecording` use this lease. Rotation and revocation therefore cannot interleave with an authorized in-flight operation.
- A busy lock fails immediately and closed sessions cannot emit a prior buffered reply. There is no unbounded wait, stale-lock steal, credential disclosure, or production key creation.

## Tests
- Seven paired-host tests, including barrier-controlled rotation, revocation and concurrent-command races, pass.
- Full focused test results and repository gate outcomes are documented in the associated checkpoint.

## Limitations
Concurrent lock acquisition fails immediately; callers need a deliberate retry policy. A process crash may leave the lock and require owner-controlled recovery. Source-only: no browser extension installed, native registration or real transcript capture. Broad repository-wide `npm run check` remains uncertified.
