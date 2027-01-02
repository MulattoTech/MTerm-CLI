# Conversation retention: native Windows FILE_ID_INFO read-only diagnostic

Date: November 16, 2026 UTC. Change: `2026-11-16-chat-continuity-win32-file-id`.

## Implemented evidence

A standalone, non-production PowerShell script invokes `CreateFileW` with zero desired access, shared read/write/delete access, `OPEN_EXISTING`, `FILE_FLAG_BACKUP_SEMANTICS`, and `FILE_FLAG_OPEN_REPARSE_POINT`; it then invokes `GetFileInformationByHandleEx` with `FileIdInfo` on the held handle. The script closes the SafeFileHandle in a `finally` block. Successful evidence is an opaque SHA-256 fingerprint over volume serial plus 128-bit file ID, never raw identifiers or a pathname.

Three offline Windows tests validate stable same-directory identity, distinct sibling identity, invalid/missing/ordinary-file refusal, and unconditionally false mutation authority.

## Security interpretation

This is an isolated diagnostic proof that the host can retrieve native FILE_ID_INFO from a directory handle. It is **not** a security-reviewed native binding for MTerm-CLI's production recorder, a proof of root ownership, trusted caller provenance, an atomic handle-relative provisioning path, ACL rollback, or a lease over the pathname. A pre-open pathname check can race, and parent reparse components are not independently resolved. The fingerprint is a diagnostic correlation token, not authentication. No mutation or recording authorization is derived from it.

The script does not alter directories or ACLs, install any component, or enable capture. Failure returns a redacted `unavailable` result; all outcomes set `authorizesMutation:false`.

## Next gate

Independently audit the Win32 interop signature, reparse-point and parent-chain checks, cancellation, denial/failure behavior, provenance, and stable handle-based authorization design. Do not connect this diagnostic to any apply pathway until reviewed and separately exercised with disposable race fixtures.
