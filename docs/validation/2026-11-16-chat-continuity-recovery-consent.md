# Conversation retention recovery consent-state model — 2026-11-16

Slice 55 adds a pure, disconnected state model for owner review of a local recovery export. It has no browser, clipboard, filesystem, network or native host side effects.

## Contract

- `idle → previewed → selected → copy-ready`. A validated preview must indicate `captureComplete:false`, `importPerformed:false`, a checksum and positive message count.
- Selecting 1–8 distinct bounded message IDs transitions to `selected` and invalidates any previous copy readiness.
- An `explicit-owner-consent` event must exactly match the preview checksum and ordered selection; it is rejected in other stages.
- Loading any new preview, even an identical one, clears selected messages and previous consent. Revocation returns to preview-only; reset returns to idle.
- Only copy-ready state produces parameters to the existing handoff builder; the state machine itself never reads content, writes a clipboard, sends messages or performs a browser action.

## Evidence

`node --test tests/conversation-retention-recovery-consent.test.mjs`: 5/5 PASS. Synthetic pure tests cover normal transitions, checksum change, changed selection/revoke/reset, malformed and forged sequence denials, and absence of side effects.

## Limitations

- This is an isolated UX contract, **not a rendered UX** and not independent proof that a human clicked consent. Event caller authenticity is unverified.
- The returned request is a snapshot and can be called again while state remains copy-ready; a future UI adapter must enforce any one-shot interaction semantics.
- Selection IDs are only checked for shape/count until the validated handoff builder verifies actual membership. No recorder, clipboard or chat submission enabled. No acceptance-stage upgrade.
