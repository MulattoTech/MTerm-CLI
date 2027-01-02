# Conversation retention: unpinned parent-root interval

Date: November 16, 2026 UTC. Change: `2026-11-16-chat-continuity-parent-root-trace`.

## Verified denial and modeled gap

The isolated read-only NtCreateFile diagnostic now has disposable tests for a missing parent, an ordinary file used as parent, and a relative parent path. All return a redacted denial without changing filesystem permissions. Existing tests continue covering child traversal, namespace-like names, and junction parents/leaves.

A separate pure trace evaluator models the identity checked before the parent handle open, the actual opened parent, and the parent to which the relative child is bound. Three deterministic tests show that a child can be correctly opened relative to a **substituted parent**, even when the earlier ancestry check targeted a different directory. Matching synthetic identities likewise cannot prove trusted caller provenance or continuous root trust. The assessor always reports `trustedRootProven:false` and `authorizesMutation:false`.

This is a synthetic race witness rather than a live Windows exploitation test. The current native diagnostic holds its parent handle while opening one relative child, but obtains the original parent from an absolute pathname after a non-atomic ancestry check.

## Decision

No-go for production ACL provisioning or recording enablement. Future work needs a trusted root handle chain, independently audited per-component relative resolution, parent reparse evidence from held handles, and race/permission tests. Source-only diagnostics and tests do not grant such authority.
