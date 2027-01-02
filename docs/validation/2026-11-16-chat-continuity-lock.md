# Conversation Retention Slice 03 — Cross-Process Lock Evidence

**UTC date:** 2026-11-16. **Model:** GPT-6 ChatGPT Web (exact variant not exposed). **Baseline:** `f5df3dac6f44616720dba013c45e647b1c5a8a74`.

## Outcome
An exclusive `events.v1.lock` file coordinates both durable append and journal replay/torn-tail repair. Exclusive `open('wx', 0o600)` is used; lock acquisition polls for at most 750ms. Every lock carries a UUID token and process/timestamp metadata; unlock checks ownership contents. Stale locks are *not* auto-stolen—owner recovery must inspect state and remove a confirmed abandoned lock manually. No automatic cleanup of user data.

## Verification
- RED: concurrency produced mismatched journal revisions; orphan-lock test incorrectly succeeded on previous code.
- GREEN: 20/20 focused synthetic tests, including two concurrent Node child processes, same-process 8-writer race, lock refusal, corruption refusal, duplicate replay, torn-tail recovery.
- `npm run build:code`: PASS.
- Prior broad `npm run check` did not finish with a summary; saved log ended in Windows `EPERM` rename in existing codex-budget-registration fixture. No full-suite PASS claimed.

## Risks
Lockfiles can remain after a process crash; timeout deliberately requires manual recovery. A hostile same-user process with direct disk write permissions may still alter journals, race symlink/file swaps or remove locks; this primitive is not an integrity or access-control boundary against malicious local processes. Directory root is caller-trusted. Journal is bounded to 16 MiB with no rotation. No production recorder or private chat capture is enabled.
