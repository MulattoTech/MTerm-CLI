# Deterministic journal-lock fault injection — Slice 67

The exclusive journal-lock function accepts an optional exclusive-open callable for isolated tests; production callers continue to use the default native `node:fs/promises.open`. This seam does not alter the retained record format, lock ownership, timeout or journaling behavior.

## Test cases (Windows disposable temporary directories)

- Two injected `EPERM` failures, then real exclusive creation: action runs once, third attempt succeeds, lock removed.
- Persistent injected `EPERM`: action never executes, bounded failure near 750 ms, no lock left behind.
- Injected `EACCES`: rejects immediately, action does not execute, no lock created.
- Existing abandoned-lock, concurrent-caller and independent-process serialization tests also pass.

Focused test result: 14 PASS, 0 FAIL.

## Limits

Fault injection proves the branch behavior, not the OS-level cause of the intermittent native `EPERM`. No actual live browser session, native-host registration, recording, ACL mutation or Codex inference.
