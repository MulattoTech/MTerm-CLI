# Conversation retention: native messaging caller-binding review

Date: November 16, 2026 UTC. Change: `2026-11-16-chat-continuity-caller-binding-review`.

## Existing boundaries inspected

`conversation-retention-native-protocol.ts` verifies a one-time, 30-second HMAC pairing challenge tied to a pinned browser extension ID; `conversation-retention-native-host.ts` maintains new/challenge/paired/closed states and requires a separate owner-controlled recording enable. `conversation-retention-paired-host.ts` binds host processing to a protected credential generation and closes on rotation/revocation. These are relevant protocol and credential boundaries, but none by itself authenticates the OS process that supplied a request or a trusted storage-root handle.

## New source-only witness

`CallerBindingReview` is an isolated, non-executable one-shot comparison of synthetic session ID, challenge-like nonce, credential generation and bounded observation time. It consumes itself on the first attempt, successful or failed. Replay, changed session/generation, malformed content, future/stale observations and explicit close all produce no-go. Even an internally consistent claim produces only `claims-consistent-review-only`, always with `callerAuthenticated:false` and `authorizesMutation:false`.

Four deterministic tests verify first-use vs replay, cross-session/generation mismatch, malformed/stale/future cases, and close behavior. The witness is not imported into the production native host or used to make recording decisions.

## No-go boundary

A client could fabricate all these claim fields. They are not HMAC verification, proof of Chrome native messaging process provenance, Windows access-token attestation or owner authority. The source-only review witness deliberately cannot authenticate. Production integration requires independently verified IPC caller identity, trusted root handle anchoring, process boundary review and explicit owner authorization; no ACL or recorder enablement is allowed based on this result.
