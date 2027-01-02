# Parent process held-handle snapshot — Slice 68

The read-only Win32 process observer now opens a second `PROCESS_QUERY_LIMITED_INFORMATION` handle to the parent PID returned by the CIM snapshot. It queries parent PID, creation FILETIME and full image path, repeats parent PID/creation query on that held handle and requires consistency and parent creation no later than child creation. Both handles are closed in `finally`.

The existing disposable spawned PowerShell child test confirms the parent PID equals its Node test process, the parent image is `node.exe`, and parent FILETIME predates the child's; missing/malformed child PID cases still fail closed. Three targeted tests pass.

**Limit:** CIM parent PID is a snapshot, and the separately opened handle does not prove the exact parent instance at child creation or authenticate native messaging origin; `parentageAuthenticated` remains false. No live browser inspection, recording, installation, registry or ACL changes.
