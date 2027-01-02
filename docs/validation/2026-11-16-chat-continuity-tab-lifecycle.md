# Conversation Retention Slice 21 - Synthetic Tab Lifecycle

**UTC date:** 2026-11-16. **Model:** GPT-6 ChatGPT Web (exact variant not exposed). **Baseline:** `afef73c1dcf048421c0c896ea8aad0c6d36cad54`.

## Implementation
- Synthetic tab ID plus monotonic navigation version binds each observation callback to the canonical ChatGPT conversation URL.
- Stale version or mid-read navigation refuses the result. No messages are assigned to a new conversation from an old tab callback.
- Explicit bounded in-memory coverage gaps track navigation, unknown conversation identity, not-visible page, invalid snapshot and tab close. No guessed message content.
- Opt-in and per-conversation exclusions are inherited from the synthetic browser observer.

## Verification
Five lifecycle tests pass: disabled default, conversation switch isolation, navigation race, coverage gap reasons, and opt-out/disable transitions.

## Limits
Not a real extension tab listener. Real ChatGPT SPA navigation, DOM mutation and ID stability are unverified. Gap events are not durable, and no private conversations were accessed.
