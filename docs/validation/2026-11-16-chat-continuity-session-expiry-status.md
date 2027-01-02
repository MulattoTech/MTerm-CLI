# Recorder status expiry parity — Slice 72

Before this change, `NativeHostSession.recordingEnabled` remained true after the gate's 60-second session deadline because it only checked for an existing session token. Actual submissions were already rejected as expired, leaving a misleading UI/status signal.

`LocalRecorderGate.sessionActive` now exposes the same clock/expiry condition used by `submit`. The native host status getter checks it, so expired sessions report disabled even if a stale in-memory token exists. This does not renew the token or alter existing write authorization.

A deterministic fake-clock test confirms the status is true at 59,999 ms and false at exactly 60,000 ms; a post-expiry record is rejected and the temporary root remains empty. No browser/owner authentication claims are made, and no real recording occurs.
