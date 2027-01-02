# Native Windows held-process observer — Slice 64

Base: `5dad2e702616852420ae557edb8bb0f2f9e3efc1`.

Implemented a standalone PowerShell read-only observer in `scripts/conversation-retention-native-process-observer.ps1`. It uses Win32 `OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION)`, `GetProcessId`, `GetProcessTimes` and `QueryFullProcessImageNameW` on one held handle; rechecks process ID and creation FILETIME; and always calls `CloseHandle` in a finally block. It does not elevate, register a native host, read browser content, grant capture or mutate ACLs.

Verified on Windows 11 only against an intentionally spawned disposable `pwsh` child. `node --test tests/conversation-retention-native-process-observer.test.mjs` — 3 PASS, 0 FAIL. Missing PID and invalid PID fail without success evidence. Test terminates only the test-owned child after observation.

Official APIs:
- https://learn.microsoft.com/en-us/windows/win32/api/processthreadsapi/nf-processthreadsapi-openprocess
- https://learn.microsoft.com/en-us/windows/win32/api/processthreadsapi/nf-processthreadsapi-getprocessid
- https://learn.microsoft.com/en-us/windows/win32/api/processthreadsapi/nf-processthreadsapi-getprocesstimes
- https://learn.microsoft.com/en-us/windows/win32/api/winbase/nf-winbase-queryfullprocessimagenamew

**Boundaries:** An arbitrary target PID and matching process image do not prove browser-launch identity, parent/child relationship, signer, extension authorization, tab origin or consent. The script is manually executable and NOT connected to the Native Messaging host or recorder. Native API calls are synchronous; the script has no live runtime authorization feature. Further work must verify actual browser-launched host context and ACL/owner integration separately.
