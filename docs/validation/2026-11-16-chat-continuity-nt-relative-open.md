# Conversation retention: isolated NtCreateFile relative-open feasibility

Date: November 16, 2026 UTC. Change: `2026-11-16-chat-continuity-nt-relative-open`.

## Read-only proof

A standalone PowerShell script compiles P/Invoke declarations for `CreateFileW`, `NtCreateFile`, and `GetFileInformationByHandleEx` inside its own short-lived process. It holds a parent directory SafeFileHandle, passes that handle through `OBJECT_ATTRIBUTES.RootDirectory`, and opens one validated child name via `NtCreateFile` using `FILE_OPEN`, `FILE_DIRECTORY_FILE`, and `FILE_OPEN_REPARSE_POINT`. The requested child access is `FILE_READ_ATTRIBUTES`; the operation does not create or modify files. Its successful output is only an opaque native FILE_ID_INFO-derived fingerprint plus `authorizesMutation:false`.

Three disposable Windows tests verify stable native identity for repeated relative opens, refusal of missing/file/traversal names, and denial of observed junction parents/leaves. Handles and unmanaged buffers are released in `finally` blocks.

## Security interpretation and gaps

This demonstrates **read-only relative-open feasibility**, not a verified production security boundary. The PowerShell/C# ABI definitions require independent review. Parent ancestry is still checked by pathname before the parent handle is opened. The leaf reparse check is not independently bound to the returned handle, and a concurrent rename/substitution could affect those observations. The code does not prove held-handle traversal from a trusted root across every component, trusted process/SID provenance, ACL permission ownership, rollback, or failure atomicity. The returned fingerprint is diagnostic correlation, not authentication.

Neither this script nor its result is connected to the MTerm recorder, provisioning approval, or permission-changing logic. Every output denies mutation.

## Next acceptance

Validate native ABI layouts and error conventions independently; test adversarial rename and reparse races, file-system variants, cancellation, rights denial, and final-handle reparse attribute checks. Only a separate reviewed implementation with trusted provenance could be considered for a production mutation pathway.
