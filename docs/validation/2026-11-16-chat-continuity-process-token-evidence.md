# Conversation retention: read-only current-process token evidence

Date: 2026-11-16 UTC. Change: `2026-11-16-chat-continuity-process-token-evidence`.

## Implemented observation

A standalone PowerShell script uses `WindowsIdentity.GetCurrent()` on Windows to observe the running process/thread identity and hashes the SID string with a domain prefix into a stable SHA-256 fingerprint. It does not print the SID, account name or raw token. It rejects unexpected arguments and returns a redacted refusal on unsupported/unavailable conditions.

Three tests confirm stable fingerprint observations across isolated PowerShell invocations, strict unexpected-argument refusal, and unconditional `remoteCallerAuthenticated:false` and `authorizesMutation:false`.

## Trust and privacy limitations

The script observes **itself**, not the ChatGPT Web user, MTerm connector, MCP request provenance, or an authenticated IPC peer. A caller-controlled process could run under the same SID. The deterministic unsalted fingerprint is pseudonymous and may be guessable from known SID candidates; it is not a secret, signature or token attestation. It must not be uploaded to GitHub with transcript data or interpreted as proof of caller authorization.

No process-token change, ACL write, directory mutation or recorder activation occurred. Independent native caller/impersonation context, secure local IPC provenance and held-root identity remain necessary before any security-sensitive operation.
