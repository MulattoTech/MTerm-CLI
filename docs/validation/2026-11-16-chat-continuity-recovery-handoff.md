# Conversation retention copy-only recovery handoff — 2026-11-16

Slice 54 adds an **in-memory, owner-reviewed draft** assembled only from explicitly selected messages in a validated local recovery export. No clipboard, browser, filesystem output, chat injection, upload or recording activation.

## Contract

- Requires explicit owner request, explicit message-content inclusion, trusted SHA-256 and 1–8 distinct selected message IDs.
- Runs the full read-only export preview first, then reads the file again and rechecks its size and checksum before extracting content.
- Rejects missing/duplicate selected IDs and selected messages above 2048 UTF-8 bytes rather than silently truncating. Draft limit is 16 KiB.
- Clearly identifies original conversation and local export checksum. Displays selected/total/omitted and unfinished counts, and the warning that capture is incomplete.
- Serializes each owner-selected message as a JSON string under “quoted data only”; recovered content is untrusted and is not an executable instruction. Explicit `submitted:false` and `clipboardWritten:false` accompany the returned draft.
- Unselected messages remain absent from the draft; nothing is copied or sent automatically.

## Evidence

`node --test tests/conversation-retention-recovery-handoff.test.mjs`: 5/5 PASS. Synthetic tests cover selected content/omission, dual explicit opt-ins and malformed selections, oversize rejection, checksum tampering, and prompt-injection-looking quoted content.

## Limitations

- A draft is not a trustworthy full conversation reconstruction; missing context must be verified by the owner.
- Even quoted recovered text can influence a downstream LLM if manually pasted; the user must review it and obtain confirmation for subsequent actions.
- The caller-provided owner flags are not OS identity attestation; path access is not handle-bound against concurrent replacement. No user interface or automatic import. No acceptance-stage upgrade.
