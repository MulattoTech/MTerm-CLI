# Owner and browser authorization candidate contract — Slice 71

The new one-shot `CaptureAuthorizationCandidateReview` is an offline, side-effect-free contract. It correlates proposed extension ID, 64-hex session ID, 48-hex consent nonce and a timestamp within 500 ms against two independently supplied probe callbacks. It consumes itself even on invalid input.

Four synthetic tests cover matching evidence, mismatches, stale/future timestamps, replay, malformed input, absent consent and throwing probes. Even exact matches produce `candidate-review-only`, with `ownerAuthenticated`, `browserOriginAuthenticated`, `recordingAuthorized` and `aclMutationAuthorized` always false.

**Security boundary:** This class does not verify whether callback implementations are actually trustworthy OS/browser/owner observers. It never calls `NativeHostSession.enableRecording()`, writes files or installs a browser/native host. A real owner gesture, actual extension provenance, private root ACL and revocation must be verified at the originating trusted mechanisms before any activation could be considered. No acceptance credit.
