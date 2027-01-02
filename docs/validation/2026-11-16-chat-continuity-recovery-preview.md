# Conversation retention read-only recovery preview — 2026-11-16

Slice 53 adds an explicit, local-only preview of a previously exported recovery JSON file. It never writes the selected file, returns message content, launches a browser, imports into a chat or enables recording.

## Contract

- Requires explicit owner request, absolute file path and the SHA-256 digest received from the export step through an independently trusted channel.
- Validates existing ordinary directory components, no symlink/junction redirects, ordinary file and 256 KiB size limit before reading.
- Compares whole-file checksum with a timing-safe byte comparison, rejects malformed JSON, unknown fields, incompatible schema or filename/conversation identity mismatch.
- Reuses canonical conversation metadata and message observation validators. Verifies stable message IDs, positive revisions, exact per-message content SHA-256, unique message IDs and a 1000-message cap.
- Returns only conversation ID, title, project, message counts by role, unfinished-message count, attachment-reference count, checksum and explicit `captureComplete:false` / `importPerformed:false` statuses. It never returns message contents.

## Verification

`node --test tests/conversation-retention-recovery-preview.test.mjs`: 6 PASS, 1 SKIP (host denied file symlink creation); junction refusal passed. Other synthetic tests cover read-only preview, consent/path/checksum gates, overall checksum tamper, recomputed checksum with invalid inner digest/identity and oversized selected files.

## Limitations

- Explicit Boolean is not authenticated owner consent, and caller must safeguard the trusted SHA-256 separately; a checksum supplied by an attacker is not proof of provenance.
- Parent-path checking is not handle-pinned against concurrent substitution. File handles and trusted OS caller identity still need a native integration.
- A preview is not an import, does not prove complete ChatGPT capture, and provides no encryption or cloud sync. No acceptance-stage upgrade.
