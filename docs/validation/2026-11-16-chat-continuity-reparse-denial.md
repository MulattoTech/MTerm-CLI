# Conversation retention: Win32 junction and reparse denial

Date: 2026-11-16 UTC. Change: `2026-11-16-chat-continuity-reparse-denial`.

## Reproduced failure and fix

A disposable Windows junction pointed to a synthetic target containing a child directory. The original native FILE_ID_INFO diagnostic rejected direct leaf junctions, but a child addressed through the junction's parent was incorrectly reported as verified. This was reproduced as a failing test before modification.

The read-only diagnostic now walks every observed ancestor from the normalized absolute target through the filesystem root, rejecting any reparse-point component and any missing/inaccessible component, with a bounded traversal depth. It preserves the leaf check and handle-held native FILE_ID_INFO observation. The same synthetic leaf- and parent-junction test passes after the change.

## Limits

The ancestor walk uses pathname observations before `CreateFileW`: a concurrent actor could swap a component between checks and open, or exploit a second substitution later. The check cannot be called TOCTOU-safe, and no independent caller/owner attestation, handle-relative permission operation, transactional rollback, or access control proof is provided. The handle is opened with zero desired access and disposed. Fingerprints remain diagnostic only; `authorizesMutation` remains false on all outcomes.

## Remaining acceptance

A production security boundary would require independently audited component-by-component handle-relative resolution, authoritative reparse and object identity checks on held handles, trusted caller provenance, denial/race test fixtures, and an explicit separate permission-changing authorization process. This diagnostic is not connected to production recording or provisioning.
