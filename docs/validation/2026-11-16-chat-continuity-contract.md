# Conversation retention contract — Slice 01

Status: SOURCE CONTRACT ONLY. No live capture, persistent journal, plugin publication, remote transcript storage, or dashboard exists as a result of this change.

## Baseline and isolation
- Repository: MulattoTech/MTerm-CLI
- Starting remote main SHA: 15dd5de8387507774f6471e4b34d108a492393dc
- Isolated worktree: H:\MTechLabs\Dev\MTerm-CLI-ConversationRetention-20261116
- Branch: feat/conversation-retention-v1-20261116
- The older C:\Tools\Dev\MTerm-CLI owner worktree was dirty and left unchanged.
- Existing private plugin m-techlabs-desktop v0.2.3 and its connection-recovery skill were inspected but not modified.

## Source scope
- src/conversation-retention.ts defines version 1 pure data records for ChatGPT Web user/assistant messages.
- Source IDs are required and validated; no fallback content-hash ID masquerades as a stable browser ID.
- Identity key combines conversation ID and message ID with SHA-256.
- UTF-8 message content is bounded to 1 MiB; observed timestamps require canonical UTC millisecond precision.
- Streaming observations become monotonically numbered immutable revisions; same-content/status redelivery is idempotent; late streaming cannot regress a final revision.
- Folder segments are deterministic, title-sanitized, bounded and include a stable conversation-ID digest to avoid collisions.
- The reducer is intentionally in-memory: a later slice must add durable append/replay and recovery after process restart.

## Deterministic RED and GREEN
- Before implementation, Node test execution failed with ERR_MODULE_NOT_FOUND for dist/conversation-retention.js (expected RED).
- Node 24.21.0, npm ci --ignore-scripts, compiled TypeScript, targeted tests, and typecheck succeeded.
- Targeted tests: 9 passed, 0 failed, 0 skipped on synthetic-only observations.
- No browser login, real chat ingestion, credentials, model inference, production MTerm restart or Cloudflare change occurred.

## Security and acceptance limits
- This is not full CLI-012, CLI-242, Web integration, browser coverage, retention durability, token redaction or full recovery acceptance.
- MTerm's existing trusted-root and capability rules must guard all later file writes and MCP tools.
- No private transcripts may enter source history, pull requests, CI evidence or public GitHub artifacts.
- Next slice: a bounded append-only file journal with corruption and restart tests; do not add capture permissions yet.

## Requirement review
- CLI-012 (recover outstanding process state): RELATED ONLY. No stage change.
- CLI-242 (migration/checkpoint vertical slices): RELATED ONLY. No stage change.
- New conversation-retention scope is a tracked extension proposal; do not alter the original immutable 300-ID seed or award maturity based solely on this module.
