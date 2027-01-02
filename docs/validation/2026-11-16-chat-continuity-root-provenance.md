# Conversation retention: configured root, held root and caller claims

Date: November 16, 2026 UTC. Change: `2026-11-16-chat-continuity-root-provenance`.

## Contract

The pure, non-executable `assessRootProvenanceClaims` distinguishes (1) a configured root fingerprint, (2) a claimed held-handle root fingerprint, (3) an expected caller SID and (4) a claimed observed caller SID. It requires bounded canonical shapes, rejects unrecognized keys, and limits claimed observation age to 60 seconds, rejecting future timestamps. Successful matching inputs yield `claims-match-review-only` and never `trustedRootProven:true` or `authorizesMutation:true`. Output excludes raw fingerprints and SIDs.

Four deterministic tests prove matching review-only claims, independent root/caller mismatch denials, stale/future denials, and malformed/injected input refusal.

## Explicit limitations

This function does not obtain an OS access token, validate process identity, attest who made the observation, or prove a trusted root handle chain. Any caller could fabricate matching strings. It is a redacted review contract, not an authentication or security boundary. The isolated NtCreateFile diagnostic remains read-only and unchanged.

A production solution requires a trusted process boundary that obtains the caller's effective token identity and configured storage root from authenticated local state, opens each directory relative to trusted held handles, independently verifies native object attributes, and passes separate security review and race/denial acceptance. Until then the decision is **no-go for ACL mutation and recorder activation**.
