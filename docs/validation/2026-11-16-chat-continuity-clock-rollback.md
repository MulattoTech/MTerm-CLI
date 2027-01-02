# Recorder clock rollback fail-closed behavior — Slice 73

The local recorder gate used the host's clock for a five-minute-maximum session lifetime, but previously treated a backward clock adjustment as ordinary time. It also accepted invalid values during session issuance and could treat NaN as unexpired during submission.

The gate now observes finite clock readings and revokes the current token when a subsequent observation goes backward or becomes non-finite. Session issuance rejects invalid and overflowing deadline calculations. Read-only status and persistence both use the same checked clock; revocation remains effective if the clock later recovers. Tests use disposable roots and fake clocks and verify no files after denied attempts.

Six focused tests passed. The first combined regression run encountered an intermittent assertion failure (actual null, expected 0); two subsequent complete runs each passed 263 tests with 0 failures and 1 skip. The precise intermittent case was not identified and requires follow-up if it recurs. This detects rollback between observed timestamps; it cannot prove true elapsed time during a gap without a monotonic time source. Platform-owned monotonic elapsed time and trusted owner/browser authorization remain future work. No live capture, native host installation, browser integration or maturity claim.
