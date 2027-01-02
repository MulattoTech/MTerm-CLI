# Conversation retention entrypoint boundary — Slice 59

Reviewed source at base `bef2403eaac81042c151e74c2bd43506687a82a9`.

- `src/conversation-retention-browser-adapter.ts` exports an opt-in observer over **synthetic DOM views**, not a browser extension/content script or browser-origin attestation.
- `src/conversation-retention-native-host.ts` exports `NativeHostSession` with challenge/HMAC pairing and a separate owner-controlled `enableRecording()` method. The protocol cannot invoke enableRecording. Pairing proof establishes knowledge of a shared secret, **not** independently attested extension origin or OS caller.
- `src/conversation-retention-stdio.ts` exports `runNativeHostIO` as a library function; no executable launcher, credential loader, install/registration procedure or production browser bridge is wired.
- No `extension/manifest.json` or `browser-extension/manifest.json` exists. The inspected three components do not call `chrome.runtime.connectNative`, specify `allowed_origins`, or register a host.
- The native session's record submission currently assigns the fixed `https://chatgpt.com` origin internally, **not** from verified browser tab evidence. Do not count this as origin attestation.

## Deterministic verification

`node --test tests/conversation-retention-entrypoint-boundary.test.mjs` — 2 PASS, 0 FAIL. Synthetic claimed browser/OS evidence and `ownerApproved` flags leave recording disabled even after valid proof. Structural test records explicit missing production entry points.

## Integration boundary

Before live capture, provide and independently test browser extension permission/identity grant; OS-attested native launcher caller binding; authenticated association of tab origin, browser extension and the pairing/owner decision; revocation and restart behavior; no untrusted protocol field can enable capture. Windows installed-host integration and permissioned real-browser observations remain **not implemented/not tested**. No runtime ACL activation, live recording or host registration was attempted.
