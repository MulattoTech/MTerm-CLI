# Conversation Retention Slice 08 — Browser Handoff Contract and IPC Diagnostics

**UTC date:** 2026-11-16. **Model:** GPT-6 ChatGPT Web (exact variant not exposed). **Baseline:** `90645aac718c807b3c37e27f3c089bef4092d57a`.

## Implementation
- New `src/conversation-retention-handoff.ts` contains *pure* Brave/Chromium Native Messaging manifest builders. The native host manifest pins one 32-character extension ID and a local Windows `.exe` with `stdio` transport. The extension manifest requests only `nativeMessaging`, `storage`, and `https://chatgpt.com/*` content script/host permission.
- Invalid extension IDs, relative/UNC/command-injection host paths are rejected.
- No extension JS, native host executable, registry entry, browser permission grant, or install operation exists. No live browser access.

## Controlled Windows test
- `node --test --test-concurrency=1 tests/codex-budget-registration.test.mjs tests/conversation-retention-pipe.test.mjs`: **15/15 PASS**; full log saved at `H:\MTechLabs\ChatContinuity\design\SLICE08_CONTROLLED_TEST.log`.
- Previously observed `EPERM` in broad `npm run check` was **not** reproduced in this controlled subset. This is not proof of broad-suite completion.
- New manifest builder tests: 3/3 PASS (initial RED module-missing confirmed).
- All focused retention tests: **41/41 PASS**. `npm run build:code` and `npm run format:check`: PASS.

## Security boundary
Raw named-pipe `origin` strings can be forged by any process that has a valid session token. Prefer browser Native Messaging registration with a pinned extension ID and explicit owner install to create the trust handoff. The eventual executable must authenticate its Native Messaging invocation, avoid logging secrets, enforce length-prefixed framing and least-privilege file access, and require the in-process opt-in gate. Windows named-pipe ACLs remain unverified. A separate security audit and explicit browser installation choice are required before capturing real conversations.

No production deployment, GitHub transcript upload, Cloudflare change or personal data capture.
