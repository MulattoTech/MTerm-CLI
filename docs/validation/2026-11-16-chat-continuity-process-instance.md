# Process instance continuity review — Slice 63

Base `caff1bc3be48fd5de07998628f879912d5b71190`.

Official Windows references:
- `GetProcessTimes`: https://learn.microsoft.com/en-us/windows/win32/api/processthreadsapi/nf-processthreadsapi-getprocesstimes — returns process creation FILETIME from an appropriately queryable process HANDLE.
- `GetProcessId`: https://learn.microsoft.com/en-us/windows/win32/api/processthreadsapi/nf-processthreadsapi-getprocessid — reports PID from process HANDLE.

`reviewProcessInstance` compares two synthetic read-only observations of the purported same held process: PID, process creation FILETIME string, executable path, and stable observer handle marker. A changed creation time with reused PID is rejected; so are changed image path, handle marker and malformed fields.

**Important limitation:** the marker is a string and cannot prove possession or integrity of a Win32 process HANDLE. Even two matching sets remain candidate-review-only; no process authentication or recording/ACL authority follows. No actual process query, native component installation, browser capture or registry mutation occurred.

`node --test tests/conversation-retention-process-instance.test.mjs` — 3 PASS, 0 FAIL. Next: design an actual native handle-owning observer with atomic lifecycle, PID/FILETIME/image queries and trusted browser integration, under isolated execution tests.
