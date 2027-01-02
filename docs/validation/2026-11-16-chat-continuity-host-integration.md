# Conversation retention: native host composition integration

Date: November 16, 2026 UTC. Change: `2026-11-16-chat-continuity-host-integration`.

## Existing behavior verified in composition

Two offline integration tests exercise existing `NativeHostSession`, `PairedNativeHost`, `NativePairingVerifier`, and the Windows DPAPI-backed `PairingSecretStore` together, without changing production source code.

1. A synthetic host completes a one-time HMAC pairing and explicit host-side enable, then closes. A separate host using the same secret starts recording-disabled, cannot accept an old proof, and leaves the disposable storage root empty because no recording message was ever submitted.
2. A DPAPI-backed host pairs, enables in memory, then the protected credential rotates. The old host refuses subsequent commands. A newly constructed host also refuses the old proof, requiring a new challenge; no real conversation data is used.

The tests observe process-session isolation, explicit opt-in, generation invalidation and replay denial, but do not establish native browser source attribution or caller OS-token provenance. No production extension, service, native messaging registration or recorder was activated.

## Remaining boundaries

These tests do not prove cross-process browser origin beyond pinned extension metadata and HMAC secret possession, and they do not solve trusted root-handle anchoring or ACL provisioning. Recording is still off by default. Independent owner security review remains required before any production capture.
