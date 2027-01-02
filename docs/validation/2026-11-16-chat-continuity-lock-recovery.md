# Conversation Retention Slice 15 - Lock Diagnostics and Owner-Gated Orphan Recovery

**UTC date:** 2026-11-16. **Model:** GPT-6 ChatGPT Web (exact variant not exposed). **Baseline:** `29e16ed43088edf6acde686e0c62a72b6dd6b255`.

## Implementation
- Secret-store lock acquisition now writes and fsyncs a versioned owner PID, unique token and timestamp.
- `PairingLockRecovery.inspect()` reports absent, owner_alive, orphaned (dead owner, at least 60 seconds old) or unknown. No mutation.
- `PairingLockRecovery.recover({confirmation:'RECOVER-VERIFIED-ORPHAN'})` is a separate function, not automatically called. It refuses active/unknown/fresh/malformed locks, rechecks file identity, and removes only the verified orphan.
- The source-only API has no production command or dashboard wiring.

## Verification
- Four tests: absent/malformed; live owner refused; synthetic dead-PID orphan requires confirmation; active store writes observable metadata.
- Focused suite and build results are recorded in the durable checkpoint.

## Security caveat
The PID check and pre-unlink metadata recheck protect against ordinary dead-process recovery mistakes, not malicious same-user filesystem tampering or a perfect atomic OS lock ownership proof. The recovery operation must remain owner-gated and unavailable to untrusted browser messages. No automatic reclaim or production deployment.
