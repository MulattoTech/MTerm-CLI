# Conversation Retention Slice 38 — Directory Identity ABA Race Evidence

**UTC date:** 2026-11-16. **Model:** GPT-6 ChatGPT Web (exact variant not exposed). **Baseline:** `6210c4f52500ab404f74c7d74fb90ac637fecb9f`.

## Verification

Three deterministic tests use disposable Windows directories. A persistent rename/replacement is visible in before/after identity snapshots. An ABA replacement (original renamed away, substitute installed, substitute removed, original restored) yields the same endpoint fingerprint while the path had referred to a different object during the interval. A stable fingerprint comparison exposes no authorization token.

## Security conclusion

Pathname-based snapshots cannot establish continuous object identity or safely authorize a later ACL mutation. The provisioning decision must retain `targetIdentityPinned:false` and `pathIntegrityVerified:false`.

See [native handle acceptance](2026-11-16-chat-continuity-native-handle-acceptance.md) for the required read-only/transactional handle strategy and acceptance gates. No ACLs, production services or real recordings changed.
