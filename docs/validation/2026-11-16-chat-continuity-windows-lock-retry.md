# Windows journal lock retry — Slice 66 (2026-11-16)

## Observation and change

An earlier full-suite run intermittently failed with `EPERM` on `open('events.v1.lock', 'wx')` during the eight-caller journal test; rerun passed. The exact root cause has not been proven. On Windows, a competing file creation can transiently fail while the prior owner is closing or removing its lock file.

`withJournalLock` now retries Windows `EPERM` alongside `EEXIST` within its existing 750 ms deadline and 20 ms delay. Non-Windows `EPERM` still fails immediately. No stale lock is stolen, no permissions are changed, and the existing manual ownership verification error remains the bounded failure.

## Verification

- `npm run build:code` — passed.
- `node --test tests/conversation-retention-store.test.mjs` — 12 consecutive runs passed (including concurrent eight-caller lock test).
- Full suite and repository checks: see Slice 66 handoff outcome.

## Limitations

This is a defensive mitigation for an intermittently observed Windows error, not a confirmed explanation of its OS-level cause. An actual persistent permission denial now waits up to 750 ms before failing closed. No live browser capture, native-host installation, registry/ACL changes, GPU inference, or paid Codex inference.
