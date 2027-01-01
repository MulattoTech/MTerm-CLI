# RDC 0.3.9 local compatibility checkpoint

Status: partial qualification; no package replacement or deployment authorized by this record.

- Base: `a5d32486dc1cb18cb077aa42622599332b2ff3cc` (local origin/main at worktree creation).
- Provider/model: OpenAI ChatGPT, exact runtime model not independently verified.
- Actual run: Node v27.0.0-alpha.0.0.0 on Windows; stable Node 24 not verified.
- Installed manifests: 0.3.1 and 0.3.9, same Node engine floor (>=22.12.0).
- Utility inventory: 26 shared JavaScript files, 6 changed, 13 added, 0 removed. Nine reviewed shared files are byte-identical.
- Dependency names: mqtt, node-forge and unbash added; @desktop-commander/telemetry-contract removed. Dependency versions and supply-chain suitability are not qualified.
- Connector metadata in the current session: 53 MTerm Live Connection calls (28 mterm_* extensions); 33 RDC calls; 24 name matches. This is advertised metadata, not behavioral equivalence or an authenticated execution of the extensions.
- Local core tool-manifest count: 25. No manifest contents or credentials exported.

## Reproduction

Run `node --test-reporter=tap local-package-compat.mjs <baseline-package-root> <candidate-package-root>` in an isolated environment with the two installed packages. The script reads package metadata and utility files, imports only the reviewed pure line-ending module, and uses in-memory synthetic strings. It starts no server and performs no network operations. The retained TAP log records nine passing tests.

## Boundaries and decision

No runtime source, extension, gateway, authentication, deployment or orchestration changes are included. The worktree is separate; production, MJobs and Orca have not been modified by this checkpoint. The 28 extensions were not exercised; there is no claim of runtime preservation beyond unchanged source and observed connector inventory. No roadmap stage is advanced. No live session or transport regression test was performed.

The reviewed text helper is identical in both installed packages, so copying it would not be an improvement. The new regression artifact is the only implementation in this checkpoint. Do not interpret this as a qualified upgrade, release, or approval for a package swap. Next safe step: review a narrowly scoped non-transport upstream change against existing tests and qualify under supported Node 24 before considering a separate source-change branch.

No personal paths, account identifiers, tokens, raw configuration, or process logs included.

Recorded UTC: 2027-01-01T01:17:09.3745672Z
