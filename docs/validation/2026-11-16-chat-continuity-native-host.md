# Conversation Retention Slice 10 — Native Host State Machine

**UTC date:** 2026-11-16. **Model:** GPT-6 ChatGPT Web (exact variant not exposed). **Baseline:** `68dd860192c2c09ec85de52a98a5c0e0f71588c4`.

## Implementation
- `src/conversation-retention-native-host.ts` hosts a pure state machine over Native Messaging framed bytes: `new → challenge → paired`, with terminal `closed` on malformed frames or failed proof.
- Recording is separately disabled by default; a trusted host-side `enableRecording()` is required after pairing. The client cannot enable recording by sending a Native Messaging command.
- The authenticated `record` command is passed through the existing local recorder gate with host-owned session token, one-time nonce and persistent journal. Repeated nonce denial remains active.
- A new process/session cannot reuse the previous pending handshake; `disableRecording()` revokes host session.

## Verification
- RED: initial missing-module test.
- `npm run build:code`: PASS.
- Four new state-machine tests plus prior focused tests: **49/49 PASS**.
- `npm run format:check`: PASS.
- No browser extension, native host executable, Windows registry entry, service, or real transcript capture.

## Security limits
Host framing and HMAC prove challenge-response protocol integrity only. They do not alone authenticate the actual browser-extension process. No trusted secret installation or browser-origin attestation exists. The state machine's `enableRecording()` is callable only by a future trusted local host controller. Any native stdin/stdout executable and browser registration require a separate opt-in security gate. Full broad repository test certification is not established.
