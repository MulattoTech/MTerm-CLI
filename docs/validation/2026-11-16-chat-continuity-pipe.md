# Conversation Retention Slice 07 — Disabled Windows Named-Pipe Adapter

**UTC date:** 2026-11-16. **Model:** GPT-6 ChatGPT Web (exact variant not exposed). **Baseline:** `1e529d6fc99e4b0dda1f09861654b33889a8b03d`.

## Implementation
- Added `src/conversation-retention-pipe.ts`: Windows named-pipe transport with random pipe name. No TCP listener and no automatic startup. Requires explicit `start()` and `enableAndIssueSession()` to accept writes.
- Bounded newline JSON frames, five-second idle timeout, one reply per request, 256-bit session and replay/nonce controls from the existing gate, and forced disable on stop.
- Durable `recorder-policy.v1.json` stores opt-out IDs across restarts using staged write/fsync/rename, and malformed policy rejects startup.
- All test pipes close after each test. No production process or listening service was started.

## Verification
- RED before implementation: module missing.
- `npm run build:code`: PASS.
- **38/38** focused synthetic tests PASS including no-listener-until-start, TCP option rejection, wrong token/origin, nonce replay, persistent opt-out, disabled mode and oversized frame rejection.

## Security assessment / blockers
- A Windows named pipe is local IPC but not proof of ChatGPT Web origin. An authenticated local process could claim `https://chatgpt.com`; origin labels are validated but remain client-supplied. Do not distribute session secrets to arbitrary browser content or extensions. Future handoff must verify extension identity/permissions and bind an origin to a trusted channel.
- Named-pipe ACL and same-user access enforcement have **not** been independently tested. Session secret mitigates unauthenticated calls but is not a substitute for OS ACL review.
- Persistent opt-out policy uses local disk and may contain temporary staged artifacts after a crash. It is not a transcript.
- No browser extension was installed, no personal conversations were captured, no plugin release or Cloudflare change was made. The full repository suite remains uncertified.
