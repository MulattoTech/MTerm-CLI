# Browser/native-host handshake boundary — Slice 69

## Observed source behavior

The native host supports a challenge/proof pairing protocol and stays recording-disabled after successful pairing. A separate launch-context inspector and Chromium origin-argument review accept matching synthetic observations only as review candidates, never authenticated origin. The host's public `enableRecording()` must be callable only by a future trusted owner-controlled path; it is **not** safe to expose directly to protocol messages or treat pairing/argv/parent PID as sufficient consent.

## Offline integration regressions

- Valid synthetic launch-origin claims plus correct pairing proof leave recording disabled, reject a record frame, and create no archive files.
- Repeated launch review and wrong extension origin cannot grant recording to a fresh host.

Two tests passed. They exercise real in-process session and review contracts using disposable temporary directories; no browser launch or native host registration.

## Required before any live launch

Trusted browser extension ID/launch lineage, owner-controlled consent gesture, pinned private storage root, ACL admission, user-visible stop/opt-out, and tested recovery must be independently established. Explicit consent must be bound to the exact authenticated origin and session and revoked on disconnect. The present test does not validate those real-world conditions or advance CLI-012/CLI-242.
