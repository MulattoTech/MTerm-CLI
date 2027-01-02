# Conversation Retention Slice 06 — In-process Authorization Gate

**UTC date:** 2026-11-16. **Model:** GPT-6 ChatGPT Web (exact variant not exposed). **Baseline:** `383dc50e40cdfaa11441d32969c7af7822e57483`.

## Scope
- `src/conversation-retention-gate.ts`: in-process `LocalRecorderGate`, disabled on startup; explicit enable/disable, per-conversation opt-out/in, 256-bit random session credentials, bounded session TTL, strict `https://chatgpt.com` origin label, one-time nonces with bounded memory and replay refusal.
- Host-owned clock injection for deterministic testing. The event request cannot supply a trusted clock; a malicious client setting a `now` field cannot extend validity.
- Fail-closed nonce consumption before persistence. Revocation clears current session; a restart defaults to disabled.
- `skills/conversation-retention/SKILL.md`: draft source recovery skill, not installed, published or loaded into the production plugin.

## Verification
- RED initially: missing gate module.
- `npm run build:code`: PASS.
- Four new gate tests plus 30 prior tests: **34/34 PASS**. Gate tests verify disabled default, invalid origin/token, expiration, replay nonce, opt-out, disable revocation, invalid nonce with no disk writes.
- Full `npm run check` remains unqualified from previous Windows run; no release/push.

## Security boundary
This module is a policy primitive, **not** an HTTP server, authenticated IPC transport, browser extension or browser permission grant. A future adapter must authenticate the local sender, restrict transport to OS-local scope, verify real request origin independent of user-controlled fields, bind sessions to that origin, persist user opt-outs, and rate-limit payloads. No live conversations were captured; source is local-only.
