# Windows parent-PID snapshot observation — Slice 65

Base: `157fbcf1910818c054571d8bc02fe1b1525eb072`.

Enhanced the read-only Win32 held-handle process observer with a bounded `Get-CimInstance Win32_Process` parent PID observation for the same explicit target PID. After CIM retrieval the observer rechecks `GetProcessId` and `GetProcessTimes` on its original held HANDLE and closes that HANDLE in `finally`. The output exposes `parentPid` and permanently `parentageAuthenticated:false`.

Windows-only disposable child test verified `child.parentPid === process.pid` for the test runner, with capture and ACL still denied. Missing/invalid PID cases continue to fail. No real browser process, registry, native host or content was inspected. During the first full-suite invocation an existing retention-store lock-file test reported Windows EPERM under concurrent load; a fresh full-suite run completed with 248 PASS, 0 FAIL, 1 SKIP. The intermittent lock issue remains a nonzero reliability finding, not a fix or proof of permanent stability.

Microsoft explicitly warns that `Win32_Process.ParentProcessId` can refer to an exited parent or an unrelated process after PID reuse; its CreationDate can help distinguish lifecycle. https://learn.microsoft.com/en-us/windows/desktop/cimwin32prov/win32-process
PowerShell official CIM query: https://learn.microsoft.com/en-us/powershell/module/cimcmdlets/get-ciminstance

This does not authenticate browser launch provenance or extension/tab consent. A CIM snapshot and target held-handle consistency are distinct assurances; a parent process handle and its creation time must be independently bound in a future integration.
