# Conversation Retention Slice 37 — Read-Only Windows Directory Identity Sample

**UTC date:** 2026-11-16. **Model:** GPT-6 ChatGPT Web (exact variant not exposed). **Baseline:** `25ffd2b77877fb86d1ab979087d1cbfc1e9d133a`.

## Implementation

`observeDirectoryIdentity(path)` reads Windows Node filesystem metadata with bigint device and inode identifiers for an existing ordinary directory, rejecting symlinks and unavailable or invalid metadata. It returns an opaque SHA-256 fingerprint rather than raw path, drive ID or inode. `compareDirectoryIdentity` reports unchanged, changed or unavailable samples. No files are written.

## Verification

Four tests cover stable repeat observation on a disposable Windows directory, rename-and-replacement detection, missing/relative refusal and malformed comparison refusal.

## Limits

This is a pathname-based diagnostic snapshot; it does not pin an open native handle or prove identity cannot be replaced between checks and writes. It is not connected to the provisioning decision as a proven safeguard. The hash is not signed attestation. No ACL or recording changes occurred.
