# Conversation Retention Slice 20 - Opt-In Synthetic DOM Observer

**UTC date:** 2026-11-16. **Model:** GPT-6 ChatGPT Web (exact variant not exposed). **Baseline:** `34c503fa3f0d975d5e515c219754ad459bf73389`.

## Implementation
- `OptInBrowserObserver` starts disabled and never calls its snapshot-reader callback until explicitly enabled.
- Per-conversation exclusion prevents reading and removes buffered in-memory revisions for that conversation.
- Synthetic visible `article` fixtures with stable message IDs are mapped through the strict Slice 19 normalizer. Hidden articles and form controls are excluded.
- Streaming changes append immutable revisions, unchanged observations deduplicate, and disable during a read cancels the pending snapshot via epoch fencing.
- No actual DOM query, extension installation, filesystem write or network traffic.

## Verification
Five deterministic synthetic tests verify disabled default, per-conversation opt-out, streaming updates and duplication, hidden/form exclusion, and disable-transition fencing.

## Limits
This is not a browser extension or a live DOM scraper. Actual ChatGPT selectors/ID behavior, visible-element proof and tab navigation handling require separate owner-approved browser integration. No personal conversation was captured.
