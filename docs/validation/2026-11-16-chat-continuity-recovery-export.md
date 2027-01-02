# Conversation retention local recovery export — 2026-11-16

Slice 52 adds an explicit, local-only export of an already validated recovery packet. No recorder activation, browser session, remote upload or personal transcript is involved.

## Contract

- Caller must supply `explicitOwnerRequest: true`, a conversation ID, local archive root and existing absolute output directory.
- Every output-directory component must be an ordinary directory; symlink/junction redirects are denied, and realpath must match the requested directory.
- Existing metadata and message journals are replayed and integrity-checked before export. Packet is marked `captureComplete:false` and contains only locally observed material.
- UTF-8 JSON v1 file is bounded to 256 KiB. A random exclusive temporary file is written and synced in the chosen directory, then published with a same-directory hard link that refuses overwriting the destination. Temporary file is removed.
- The return value includes the final file path, SHA-256 digest and byte count. No network side effects. Export file contains plaintext observed content and should remain in a private directory under the owner's control.

## Evidence

`node --test tests/conversation-retention-recovery-export.test.mjs`: 5/5 PASS. Synthetic fixtures cover atomic publication, no-clobber repeat export, explicit request and absolute/existing directory gates, Windows directory junction refusal, and payload exceeding configured limit. No personal chat text captured.

## Limitations

- The explicit-owner flag is an API input, not authenticated OS user consent or a live UI workflow.
- Path-component checks are not a race-free handle-bound security boundary against an adversarial concurrent directory rename. A trusted native host with verified caller and pinned directory handle remains future work.
- Hard-link publication requires same-volume support, and no cross-filesystem fallback is attempted.
- No automated import, encryption, cloud backup or production enablement. No acceptance-stage upgrade.
