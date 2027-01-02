# MTerm-CLI RDC GUI Load Balancer — implementation roadmap

## Current release (2026-12-31)

- Windows WPF GUI with dark theme, per-account cards, independent scrolling, add/pair/start/stop/unpair and official device-dashboard shortcut.
- Four profile records maintained as user-local state; private profiles, credentials, PID records, logs and staged npm packages are **excluded from source control**.
- Dedicated, pinned Desktop Commander **0.3.9** runtime under `vendor/dc-0.3.9`. MTerm-CLI's shared 0.3.1 bridge remains untouched as an emergency fallback.
- Four independently authenticated managed devices verified online by Remote Desktop Commander as 0.3.9. The formerly active fourth-account pairing terminal was retired after exact process identity verification. Original MTerm-CLI fallback preserved.
- Stale managed/pair PID files are safely archived only if the recorded PID no longer exists; live or reused PIDs fail closed.

## Planned: bounded parallel execution

1. **Provider capability review:** confirm explicit permission and documented account-level usage telemetry; no guessing, limit circumvention, or unverified quota pooling.
2. **Local account scheduler:** queue independently authorized tasks with a maximum of four concurrent account workers, per-worker admission checks and bounded CPU/RAM pressure.
3. **Safety:** never retry a possibly executed destructive command automatically; idempotency keys for read-only probes only; per-job user authorization, cancellation, timeout, and audit trail.
4. **Supported routing:** only route through officially supported authenticated MCP connections. ChatGPT's installed connector is selected outside this GUI; the GUI cannot change the destination of an arbitrary ChatGPT tool call.
5. **Quota UI:** poll through authorized documented endpoints if available. Display 'unknown' otherwise. Provider-reported remaining usage is not the same as an API guarantee of independent quota allocation.
6. **Reliability:** explicit rollback, independent review, smoke tests on clean profiles, Windows sign-in startup option (opt-in), health-check and recovery thresholds.
7. **Delivery:** GitHub Actions syntax/smoke checks, tagged releases, no secrets in artifacts, and digitally signed Windows installer only once qualified.

## Guardrails

- Never remove or overwrite `H:\MTechLabs\MCP` from this project's install/update path.
- Never copy or commit `.desktop-commander-device/device.json`, `accounts.json`, browser cookies, auth tokens, logs, or profile directories.
- Never kill a live pairing terminal simply to free an account slot.
- Keep Fast off for unrelated Orca/MJobs work; this project must not alter other workloads.
- Four simultaneous independent workers **do not** imply fourfold throughput or unlimited calls; network, provider, scheduling and policy limits apply.
