# Conversation Retention Slice 05 — Metadata History and Trust Boundary

**UTC date:** 2026-11-16. **Model:** GPT-6 ChatGPT Web (exact variant not exposed). **Baseline:** `1d5a789eeb06fcf334248348c5caee4e57f86df2`.

## Outcome
- Recorder folders are now derived from stable conversation ID rather than editable title; first metadata is in `metadata.v1.json`.
- Subsequent actual title/project/attachment reference changes append verified records to `metadata-revisions.v1.jsonl`, with monotonic revisions and SHA256 checks. Identical metadata is idempotent, including a new observation timestamp.
- Replay validates the immutable initial metadata and all complete journal frames under the conversation lock. Corrupt complete frames fail closed. Torn trailing lines are truncated and fsynced while locked.
- V1 title-based directories from prior synthetic tests are not migrated automatically. No production recorder archive exists; a migration would need read-only discovery and explicit user approval if used later.

## Security/authorization boundary for future browser capture
This module accepts data from an in-process caller explicitly supplying an envelope and observation. It is **not** an authenticated transport, HTTP endpoint or MCP tool. Before enabling any browser sender, require:
1. Explicit browser-extension install/permission choice scoped to `https://chatgpt.com/*`, with no credential/cookie capture.
2. A locally bound, authenticated recorder endpoint (loopback-only, unguessable session token, strict origin check and replay/CSRF resistance), or equivalently an OS-local IPC interface.
3. A user-visible pause/off switch, a per-conversation opt-out and controls to avoid sensitive chats.
4. Bounded event rate/size, origin/project/source provenance validation, and audit of every ingestion permission.
5. A separate, independently verified progress-receipt channel: do not infer command success from model prose.
6. Never send unencrypted transcript content to GitHub or Cloudflare by default.

## Verification
- RED: title rename forked archive path; attachment changes were rejected; corrupt metadata journal was not detected.
- GREEN: 30/30 focused synthetic tests, including metadata history, duplicate update, torn tail repair and corruption denial.
- `npm run build:code`: PASS.
- Broad `npm run check` remains unqualified; separately tested codex-budget-registration fixture 11/11 PASS in Slice 04.

No browser extension, private conversation capture, production plugin update or external publication.
