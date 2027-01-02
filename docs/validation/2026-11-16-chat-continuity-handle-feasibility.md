# Conversation retention: read-only Windows handle feasibility

Date: 2026-11-16 UTC. Change: `2026-11-16-chat-continuity-handle-feasibility`.

## Evidence

On the Windows host, Node.js 24.21.0 successfully opened an existing directory with `fs.openSync(path, 'r')`, then `fstatSync(fd).isDirectory()` returned true. The new asynchronous `probeReadOnlyDirectoryHandle` opens a directory read-only, obtains bigint `FileHandle.stat` metadata from that open handle, and compares it with pre/post `lstat` observations while the handle is held. It then closes the handle. Tests use disposable synthetic targets.

The returned result contains only redacted booleans and an observation status. It never returns the path, dev/inode, file handle, SID or access token. Missing targets, ordinary files, invalid paths, and unsupported platforms fail closed.

## Critical boundaries

A Node `FileHandle` plus `stat` is **not** a verified native Windows `GetFileInformationByHandleEx(FileIdInfo)` result or a proven handle-relative mutation transaction. Before/after pathname observations still have an ABA/race blind spot. Even a `matched` response is a read-only feasibility observation, not a durable path lease, owner identity, reparse-point guarantee, ACL change authority or security attestation.

`nativeFileIdInfoVerified` and `authorizesMutation` are intentionally and unconditionally false. No production recorder, browser extension, ACL provisioning or permission-changing code is activated.

## Next acceptance investigation

Choose and separately review a supported, auditable Win32 interop mechanism that can demonstrate FILE_ID_INFO identity from a held directory handle, reparse-point handling, stable authorization context, failure atomicity and rollback. Exercise disposable race and access-denial fixtures before any proposal for a provisioning apply path. If those conditions cannot be independently proven, retain the read-only design.
