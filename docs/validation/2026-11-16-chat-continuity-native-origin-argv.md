# Browser-native launch argument feasibility — Slice 61

Base: `e8ee3d9614c6c46d5880d836c3233ea9be70c630`.

Official protocol references:
- Chrome Native Messaging: https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging
- Microsoft Edge Native Messaging: https://learn.microsoft.com/en-us/microsoft-edge/extensions/developer-guide/native-messaging

Both document a browser-passed native-host **first argument** `chrome-extension://<extension-id>/` and on Windows an optional `--parent-window=<decimal>` argument. A native host manifest restricts allowed origins, and Windows host discovery uses registry entries. These are browser-managed controls only when genuinely launched through the browser; an arbitrary process can imitate command-line strings. The parent window is not OS caller attestation, and a valid string does not prove the tab URL or owner consent.

`reviewNativeOriginArgv` validates strict host-only argv shape, exact expected extension ID, and bounded optional decimal parent-window text; it never permits recording or ACL changes. The caller must strip executable/script argument slots first. No registry writes, host executable, browser permission prompt or live inspection was attempted.

Offline test: `node --test tests/conversation-retention-native-origin-argv.test.mjs` — 3 PASS, 0 FAIL. Next feasibility: source-verified installed host launch provenance and OS process lineage adapter, distinct from browser tab/consent attestation.
