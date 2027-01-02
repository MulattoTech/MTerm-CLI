# Conversation retention origin evidence comparison contract — 2026-11-16

Slice 58 adds a read-only, non-authorizing comparison of two independent-looking origin channels: browser extension claimed ID vs. transport-observed ID and native claimed caller fingerprint vs. OS-observed fingerprint.

## Decision contract

- Each channel returns `missing`, `malformed`, `mismatch` or `candidate-only`.
- Strict browser extension ID (32 a–p lowercase letters) and redacted SHA-256 fingerprints are required for a candidate.
- A match is only **candidate-only**. Passing matching strings to a function is not independent OS/browser provenance; the observer's actual trust is outside this module.
- Results contain no IDs, caller secrets or raw observations. The deterministic digest covers only redacted classifications.
- Always `authenticated:false`, `permitsCapture:false`, `permitsAclMutation:false`.

## Evidence

`node --test tests/conversation-retention-origin-evidence.test.mjs`: **5/5 PASS**, covering matching claims, independent mismatches, absent observations, malformed/injected identities, determinism and redaction.

## Limitations

No authenticated operating system caller-token verification, trusted browser runtime binding, signed evidence chain or handle-pinned IPC identity exists in this contract. These input objects could be forged by a caller. This is diagnostic review only and cannot enable recording, ACL changes or a new trust state.
