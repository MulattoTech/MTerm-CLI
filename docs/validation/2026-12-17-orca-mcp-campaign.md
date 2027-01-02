# MTerm-CLI / Orca MCP campaign checkpoint — 2026-12-17

Campaign ID: `mterm-orca-mcp-20261217`. Status: Phase 1 in progress; Phase 2 implementation candidate, NOT admitted or released. Integration owner: ChatGPT connected local tools. Source base: `MulattoTech/MTerm-CLI` main `a5d32486dc1cb18cb077aa42622599332b2ff3cc`. Branch: `feat/orca-mcp-packs-20261217`. Development checkout: `H:\DEV\MTerm-Orca-MCP-20261217`.

## Verified discovery

- Orca CLI: `H:\Apps\Orca\resources\bin\orca.exe`, version 1.4.312, `agent-context --json` exposes 440 commands and machine-readable flags/usage.
- Orca runtime at inspection: stopped (`app.running=false`, `runtime.reachable=false`). No worker, Task, inbox or gate live-state claim. No Orca start or worker dispatch performed.
- CLI supports read-only `status --json`, `orchestration worker-list --json`, `task-list --json`, `check --peek --json`, `gate-list --json`. Exact flags were read from installed CLI's machine-readable schema.
- MTerm optional ABI 1 requires Node 24, pinned one-shot sidecars and `--allow-exec`; that same flag permits general process tools. Do not wire writable Orca adapters through that grant. Individual per-connection selection exists but does not create independent authorization.
- Existing GitHub PR #300 is unrelated draft. Existing `C:\Tools\Dev\MTerm-CLI` worktree has pre-existing modified/untracked files; not changed. Existing mainline modernization checkout stays on PR #300 branch; untouched.
- Cloudflare staging Worker `mterm-gateway-staging` verified as distinct deployed infrastructure; production bridge/plugin binding has not yet been qualified end-to-end.
- Reference upstream BuildContext/orca-mcp is MIT and exposes status/dispatch/await/release patterns; not installed or copied. Remaining reference repositories verified as reachable, not audited for code reuse.

## Candidate implementation and tests

- Added `src/orca-observe.ts`, a bounded argument-array, no-shell read-only CLI adapter with explicit mapping and typed argument validation. Includes no startup, write, dispatch or approval commands.
- Added `tests/orca-observe.test.mjs`, two preliminary static guardrail tests, both passing on current local Node. `git diff --check` clean. These tests do NOT establish behavior, MCP registration, build or release qualification.
- Full TypeScript typecheck unavailable in current checkout using reuse junction to `C:\Tools\Dev\MTerm-CLI\node_modules`: `src/editing/syntax-validator.ts` fails TS2307 for missing `acorn`. The workstation default Node is 27.0.0 alpha, not required Node 24. No paid API/model inference.

## Exit gates

Phase 1: partial; secure authorization boundaries and exact deployment/source ownership require additional inspection.
Phase 2: started candidate source only; no MCP tool registration, no protocol tests.
Phases 3–6: not started.

## Next execution

1. Resolve exact Node 24 and dependency install in isolated checkout (no changes to working production environment); use existing pinned package metadata. Avoid additional side effects to unrelated worktrees.
2. Add behavioral tests with a fake Orca executable, prove bounded stdout, JSON validation, timeout, nonzero exit, no side effects and no shell command injection.
3. Audit `mcp.ts` native registration and choose an independently authorized read-only registration path; implement targeted MCP protocol tests after test dependencies work.
4. Continue verification of production gateway/plugin owners independently before promotion. No production changes authorized by this checkpoint.
## Dependency qualification continuation — 2026-12-17

- Starting HEAD a242434ff77b95f2ae3ec12d8927d177e61a0f8b; clean checkout. Actual SDK SHA-256 fe2a319a6c282893d657479a67c821a62addd947e4277964b8db653762c77692 and SHA-512 matched provenance, package-lock and npm-shrinkwrap.
- Node 24.21.0 located in retained npm cache; npm CLI 12.1.0 under that runtime. Direct offline ci rejected remote SDK with EALLOWREMOTE, as expected. Policy allow-remote=none, strict-ssl=true, audit=true retained.
- Temporary manifests in worktree Git metadata directory replaced only the SDK URL with file:./sdk.tgz (verified archive); npm ci --ignore-scripts --offline exited 0, 20 packages installed. Copied installed tree into empty ordinary campaign node_modules; no shared junction. npm ls --all exited 0 in both stage and checkout; other-platform optional TypeScript packages absent as expected. Offline install reported zero vulnerabilities; not fresh online audit evidence.
- Committed package.json, package-lock.json and npm-shrinkwrap.json unchanged. Typecheck exit 0; build:code exit 0; preliminary Orca static tests 2/2 pass. Full build exit 1 at roadmap:check: stale roadmap review; no gate bypass or full build pass claimed.
- Next: review affected roadmap IDs/evidence, restore roadmap gate, then behavioral and MCP protocol qualification. Phase 2 remains candidate only. No production changes, worker launches or paid inference.

## Roadmap recovery continuation
- Review 2026-12-17-orca-observe-roadmap covers CLI-064/197/259/265/276/285/287/288/293 with no stage credit. Supported review/render/check and full npm run build passed under Node 24.21.0. Roadmap remains 29.36%, 300 requirements, 45 blocked. Static tests 2/2 passed; behavioral and MCP protocol qualification remain pending. No production changes, workers or paid inference.
