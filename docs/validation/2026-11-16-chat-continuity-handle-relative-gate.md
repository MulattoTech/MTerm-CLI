# Conversation retention: handle-relative resolution go/no-go

Date: 2026-11-16 UTC. Change: `2026-11-16-chat-continuity-handle-relative-gate`.

## Official Windows mechanism comparison

| Candidate | Verified capability | Security limitation | Disposition |
| --- | --- | --- | --- |
| Node `lstat` before/after | Observes pathname identity at discrete instants | ABA substitution between observations | No-go for authorization |
| `CreateFileW` absolute path with `FILE_FLAG_BACKUP_SEMANTICS` and `FILE_FLAG_OPEN_REPARSE_POINT` | Opens directory / leaf reparse point; native `FILE_ID_INFO` can identify the held object | Parent path resolution is not pinned component by component | Diagnostics only |
| `NtCreateFile` with `OBJECT_ATTRIBUTES.RootDirectory` | Microsoft documents a name relative to a held directory handle | Requires carefully audited per-component traversal, native bindings, reparse/namespace policy, process provenance and error handling | Research candidate, not approved |
| Dedicated reviewed native helper | Could encapsulate relative traversal and validation | No reviewed implementation, signed binary or independent acceptance yet | Not available |

Official references:
- [CreateFileW](https://learn.microsoft.com/en-us/windows/win32/api/fileapi/nf-fileapi-createfilew)
- [GetFileInformationByHandleEx](https://learn.microsoft.com/en-us/windows/win32/api/winbase/nf-winbase-getfileinformationbyhandleex)
- [FILE_ID_INFO](https://learn.microsoft.com/en-us/windows/win32/api/winbase/ns-winbase-file_id_info)
- [NtCreateFile](https://learn.microsoft.com/en-us/windows/win32/api/winternl/nf-winternl-ntcreatefile)

## Executable no-go gate

`reviewHandleRelativeProof` is a pure, non-executable checklist with seven required claims: pinned root handle, relative component opens, reparse chain held, native file-ID comparisons, trusted caller provenance, denial/race tests reviewed, and rollback/failure atomicity reviewed. Missing, malformed or extra claims return no-go. Even an all-true synthetic claim produces only `requires-independent-review`, with `nativeBoundaryVerified:false` and `authorizesMutation:false`. Four deterministic tests prove these properties.

## Decision

**No-go for provisioning apply or recording activation.** Native relative traversal has not been built, independently reviewed or validated. The previous diagnostic and synthetic race model are evidence only. A subsequent slice may establish a read-only, isolated prototype with exhaustive denial/namespace checks, but it must not be promoted to a trust boundary without explicit independent review and authorization.
