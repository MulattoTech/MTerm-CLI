# Windows process provenance feasibility — Slice 62

Base: `78857ec305cef35cb1d19034fac4260ff66e12cd`.

Authoritative Microsoft API references:
- `GetNamedPipeClientProcessId`: https://learn.microsoft.com/en-us/windows/win32/api/winbase/nf-winbase-getnamedpipeclientprocessid — requires the handle for a pipe created using `CreateNamedPipe`; cannot be assumed valid for browser Native Messaging stdio.
- `PROCESSENTRY32W.th32ParentProcessID`: https://learn.microsoft.com/en-us/windows/win32/api/tlhelp32/ns-tlhelp32-processentry32w — identifies a parent PID in a process snapshot; does not alone bind that PID to a browser-originated session.
- `QueryFullProcessImageNameW`: https://learn.microsoft.com/en-us/windows/win32/api/winbase/nf-winbase-queryfullprocessimagenamew — obtains a process image path from a handle with query rights; paths/parent IDs do not prove signer, process lifecycle continuity or browser tab consent.

The source-only `reviewWindowsProvenance` distinguishes stdio from explicitly owned named-pipe observations, rejects named-pipe PID supplied for stdio, validates bounded parent snapshot claims, and always returns unauthenticated/non-activating results. The classifier does **not** invoke Windows APIs or claim evidence of real MulattoTechBox processes.

Offline test: `node --test tests/conversation-retention-windows-provenance.test.mjs` — 3 PASS, 0 FAIL. No process introspection of personal sessions, registry changes, ACL operations or capture.

Next: design a genuine OS-backed, handle-bound read-only observer in a separate explicitly supported native component, including PID reuse and process-start-time checks; require actual browser/extension and owner consent evidence independently.
