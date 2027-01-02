# Conversation Retention Slice 11 — Source-only Stdio Lifecycle Harness

**UTC date:** 2026-11-16. **Model:** GPT-6 ChatGPT Web (exact variant not exposed). **Baseline:** `e81efe987b470eedd8510d23d8897e2c5f8c70e4`.

## Implementation
- `src/conversation-retention-stdio.ts` adds a pure Node stream adapter for the existing NativeHostSession, using only framed binary responses on stdout.
- Bounded startup/idle timeout (10ms–60s), serialized chunk processing, EOF shutdown, malformed/truncated input fail-closed termination and host recording revocation.
- `NativeHostSession.finishInput()` closes its decoder and revokes recording at process-end.
- There is no process executable, secret loader, browser extension, registry registration, Windows service, or active listener.

## Verification
- RED: missing stdio module.
- New 4 tests: framed synthetic challenge followed by EOF, idle timeout, malformed frame without stdout leak, and actual spawned Node child with piped stdin/stdout and clean exit.
- Focused suite: **53/53 PASS**; `npm run build:code`, `npm run format:check`: PASS.
- All child processes and streams close. No actual conversation contents used.

## Security and release gates
Stdio harness does not validate OS/browser origin by itself. Secure pairing secret provision, trusted owner-side enablement, native host executable signing/path integrity, browser registration and independent Windows ACL review are still unimplemented. The full repo suite lacks a final PASS. Do not install or enable capture automatically.
