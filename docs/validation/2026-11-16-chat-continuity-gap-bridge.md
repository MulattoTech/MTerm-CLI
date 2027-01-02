# Conversation Retention Slice 23 - Opt-In Lifecycle Gap Bridge

**UTC date:** 2026-11-16. **Model:** GPT-6 ChatGPT Web (exact variant not exposed). **Baseline:** `834763cb44128e22832eef790dd79842fde6ec8d`.

## Implementation
- `OptInCoverageGapBridge.flush()` writes synthetic lifecycle gap events only after explicit enable and only if not per-conversation excluded.
- `SyntheticTabLifecycle` now removes pending gaps for excluded conversation IDs and suppresses new excluded gaps.
- Journal append succeeds before the lifecycle acknowledges a gap; failure retains pending event for explicit retry.
- No browser capture, transcript text, network operation or production install.

## Verification
Five new integration tests cover disabled persistence refusal, enabled restart replay, opt-out, disabling before flush, and failed-write retry. Existing lifecycle tests pass.

## Remaining concurrency risks
There is no transactional cancellation once an asynchronous journal append starts; opt-out or disable could race its final write. A process crash after append but before in-memory acknowledgment could duplicate a gap on retry. A future source slice must introduce durable event identity and authority fencing before deployment.
