# Conversation retention synthetic end-to-end recovery integration — 2026-11-16

Slice 56 tests the composition of existing implementation layers without enabling any live recorder, browser read, clipboard write or network publication. No production source runtime behavior is changed.

## Tested chain

1. Explicit synthetic observations are validated and appended to local metadata/message journals in a disposable root.
2. An owner-requested local v1 export is validated and atomically published to a chosen disposable directory.
3. Read-only preview checks file SHA-256, schema, identities and per-message digests.
4. Pure consent-state transitions require preview, selection and checksum-bound owner-consent event.
5. Copy-only handoff builder rechecks the file and returns only explicitly selected quoted observations with missing-history warnings.

## Evidence

`node --test tests/conversation-retention-recovery-integration.test.mjs`: **4/4 PASS**.

- Synthetic journal → export → preview → consent → handoff returns selected messages only, does not modify export or create another file.
- Tampered file after the consent event refuses handoff by checksum.
- Changing selected IDs invalidates copy-readiness, requires new explicit consent and yields only newly selected data.
- Re-previewing an identical checksum invalidates prior consent.

## Limitations

- All observations are synthetic; no real ChatGPT transcript is captured or transferred.
- Events are simulated and do not attest to a person clicking in a real browser.
- No runtime UI, clipboard, chat submission or cloud synchronization. Full capture completeness and native caller provenance remain unproven. No requirement stage change.
