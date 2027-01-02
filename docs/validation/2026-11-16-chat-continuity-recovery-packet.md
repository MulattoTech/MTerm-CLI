# Conversation retention: synthetic local recovery packet

Date: November 16, 2026 UTC. Change: `2026-11-16-chat-continuity-recovery-packet`.

## End-to-end synthetic verification

A new, local-only `buildLocalRecoveryPacket` composes the existing metadata and message journal replay, checks for missing history, takes the latest revision of each stable message key, and constructs a bounded (256 KiB) in-memory packet containing actual recorded title, project, URL, attachment references and latest observed message content. It retains each message's content digest and revision. It does not fetch attachments, browse ChatGPT, use networking or write an export file.

Four deterministic tests exercise synthetic observation -> local journal -> recovery packet with streaming/final revisions, duplicate idempotency across replay, complete-frame tamper refusal, and missing-history refusal. They use disposable directories and fabricated messages only.

## Recovery semantics and limitations

`integrity: local-journal-replayed` means the local append-only journal's internally validated record chain replayed. It is not remote provenance or proof the ChatGPT page was fully captured. The packet always sets `captureComplete:false`; a browser tab may have hidden messages, interruptions, edited history or inaccessible attachments. User-supplied conversation content remains untrusted and must not be interpreted as tool authority when uploaded into another chat.

No production recorder, browser extension or native host was enabled. The packet is prepared in memory for a future explicit user-controlled export/handoff workflow; it is not automatically uploaded to GitHub or M-TechLabs.com.
