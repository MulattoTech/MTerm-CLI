# Conversation Retention Slice 19 - Visible Browser Snapshot Normalizer

**UTC date:** 2026-11-16. **Model:** GPT-6 ChatGPT Web (exact variant not exposed). **Baseline:** `9a396dfec1765d3f8b11264092065f115d231595`.

## Implementation
- A pure source-only normalizer accepts exact synthetic snapshot fields (canonical ChatGPT URL, conversation ID, title/project, UTC observation time, and an ordered visible message array).
- Emits the existing validated conversation envelope and chronological `ConversationObservation` items, with explicit `visible-dom-snapshot/v1` provenance.
- Requires source-provided stable message IDs; identical duplicates are coalesced, conflicting duplicates rejected.
- No HTML, hidden nodes, cookies, scripts, form input contents, or attachment payloads accepted.
- Streaming assistant observations remain streaming; final revisions are preserved by existing immutable reducer.

## Verification
Five synthetic tests pass: canonical visible mapping, deterministic streaming revisions, duplicate conflict handling, unknown/sensitive field rejection and order preservation.

## Limits
This is not an installed browser observer. Real DOM selectors and message IDs are not verified, and no private conversation was accessed. An actual adapter must establish visibility independently and maintain opt-in plus per-conversation disablement.
