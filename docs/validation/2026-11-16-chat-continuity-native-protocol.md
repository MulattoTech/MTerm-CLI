# Conversation Retention Slice 09 — Native Messaging Frames and Pairing

**UTC date:** 2026-11-16. **Model:** GPT-6 ChatGPT Web (exact variant not exposed). **Baseline:** `137bcf16314fc004cf392e5b47305d92a209088f`.

## Implementation
- `src/conversation-retention-native-protocol.ts`: pure, deterministic Chrome Native Messaging framing: little-endian 32-bit byte count; at most 1 MiB JSON payload; strict UTF-8 and JSON object validation; incremental decoder for fragmented/batched input; failure on truncated, oversized or malformed frames.
- Single-use host-generated 24-byte pairing nonce, 30-second host-clock expiration and HMAC-SHA256 proof bound to a pinned 32-character extension ID and 32-byte-or-longer secret. Invalid ID, secret, nonce, proof, expiry and nonce reuse fail closed.
- The secret must be provisioned only through a trusted owner-controlled setup, not sent to a website or included in a transcript. This component does not provide that provisioning mechanism.

## Verification
- RED: first new test failed because module did not exist.
- `npm run build:code`: PASS.
- New 4 protocol tests and preceding retention tests: **45/45 PASS**.
- Explicit oversized chunk test rejects a burst before unbounded buffering.

## Unresolved trust boundary
The challenge binds knowledge of the pairing secret and an extension-ID string, **not** the OS identity of the launching process. The identity must additionally be enforced by the browser's Native Messaging registration, an approved native host, local user/ACL policy, and secure secret distribution. No executable, registry entry, extension scripts, browser capture or production listener were created. Full repository-suite qualification remains pending.
