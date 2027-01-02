# Synthetic owner-control and revocation — Slice 70

Three new offline tests extend the native-handshake boundary suite.

1. A correctly paired native host denies protocol commands such as `enableRecording` and `enable`, and rejects forged owner approval fields. No archives are created.
2. A direct host-side `enableRecording()` call (test-only simulation of a trusted owner command) is immediately revoked by `disableRecording()`; subsequent record messages fail, and closing forbids re-enable.
3. Input disconnection closes an enabled synthetic session; previous challenge/proof cannot be reused by a fresh host, and no files are created.

Five focused tests pass. No code path for proving real owner identity was introduced. A future production owner adapter must independently attest consent, origin, storage ACL and session identity before calling the host method; protocol JSON must never be such an adapter. These tests use only disposable directories and do not enable production recording.
