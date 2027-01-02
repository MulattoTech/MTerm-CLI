# Conversation Retention — Native Windows Handle-Pinned Security Acceptance (Design Only)

Date: 2026-11-16 UTC. No native implementation or privilege change in this slice.

## Evidence

Disposable Windows path races proved:
1. A persistent directory replacement changes the current `dev/ino` fingerprint.
2. In an ABA sequence (original → substitute → original), the before/after fingerprints match even though the path referred to another object in between.
3. Matching pathname fingerprints never confer permission to mutate.

## Required conditions before any ACL mutation implementation

1. **Trusted caller**: a locally authenticated owner-specific command bound to an approved executable and process context, not a caller-supplied boolean or SID-only equality.
2. **Pinned objects**: open preapproved parent/target directory handles, reject reparse points, and retain handles across checks and any operation. Use Windows directory-capable `CreateFileW` semantics, including deliberate reparse-point handling.
3. **Native identity**: obtain volume/file identity through a handle (e.g., `GetFileInformationByHandleEx(FileIdInfo)`); compare the exact pinned handles, rather than only path `stat` observations.
4. **No path re-resolution authority**: authorization must bind any prospective ACL operation to the verified open object, not a newly resolved path after preflight.
5. **ACL transaction**: obtain and preserve the original security descriptor for verified rollback; revalidate target and owner authority at the commit boundary; retain a bounded exclusive lease.
6. **Failure receipts**: differentiate not-started, committed, rolled-back, unknown and recovery-required outcomes; never report success on an unconfirmed write, rollback, close or fsync.
7. **Independent gates**: exact-head deterministic race/ABA tests, Windows ACL tests, independent review, installed-package checks and real-owner scoped acceptance are required before a production entry point exists.

## Current block

No verified native handle-relative ACL transaction or trusted process binding exists. `targetIdentityPinned`, `pathIntegrityVerified`, `rollbackVerified`, `recoveryVerified`, `exclusiveLeaseHeld` and owner provenance must remain false in the provisioning decision.

References (primary Windows documentation):
- [CreateFileW](https://learn.microsoft.com/en-us/windows/win32/api/fileapi/nf-fileapi-createfilew) — directory open and reparse-point flags.
- [Obtaining a Directory Handle](https://learn.microsoft.com/en-us/windows/win32/fileio/obtaining-a-handle-to-a-directory).
- [FILE_ID_INFO](https://learn.microsoft.com/en-us/windows/win32/api/winbase/ns-winbase-file_id_info) — handle-based identity information.

No part of this document authorizes changing current workstation ACLs.
