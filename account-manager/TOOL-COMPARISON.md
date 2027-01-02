# MTerm-CLI / MTerm-CLI Live Connection / Desktop Commander 0.3.9 — capability comparison

Audit date: 2026-12-31. The inventory is of **tools exposed to this ChatGPT conversation**, cross-checked against the local `H:\MTechLabs\MCP\state\tool-manifest.json` (25 base tools). Tool exposure can differ by installation, permissions and deployment profile.

## Counts

| Surface | Exposed callable tools |
| --- | ---: |
| MTerm-CLI canonical plugin (standalone direct connection) | **Not independently available in this conversation** |
| MTerm-CLI Live Connection | **53** |
| Desktop Commander Remote connector | **33** |
| Names shared between MTerm Live and RDC Remote | **24** |
| MTerm Live-only | **29** |
| RDC Remote-only | **9** |
| Underlying pinned local Desktop Commander core manifest | **25** |

The local MTerm-CLI shared Desktop Commander core is **0.3.1**, while the separate RDC manager uses **0.3.9**. Do not conflate their package versions with connected plugin versions.

## Shared 24 standard tools

`get_config`, `set_config_value`, `read_file`, `read_multiple_files`, `write_file`, `write_pdf`, `create_directory`, `list_directory`, `move_file`, `start_search`, `get_more_search_results`, `stop_search`, `list_searches`, `get_file_info`, `edit_block`, `start_process`, `read_process_output`, `interact_with_process`, `force_terminate`, `list_sessions`, `list_processes`, `kill_process`, `get_usage_stats`, `get_recent_tool_calls`.

The shared MTerm core has a 25th tool: `give_feedback_to_desktop_commander`.

## MTerm Live-only (29)

**Core feedback (1)**: `give_feedback_to_desktop_commander`.

**Safe mathematics (4)**: `mterm_math_evaluate`, `mterm_math_solve`, `mterm_math_verify`, `mterm_math_convert_units`.

**System inventory and containers (2)**: `mterm_system_inventory`, `mterm_container_list`.

**Hyper-V tools (9)**: `mterm_vm_list`, `mterm_vm_inspect`, `mterm_vm_network_map`, `mterm_vm_disk_health`, `mterm_vm_diagnostics`, `mterm_vm_change_plan`, `mterm_vm_start`, `mterm_vm_shutdown`, `mterm_vm_checkpoint_create`.

**Git/code tools (8)**: `mterm_repo_inspect`, `mterm_code_diagnostics`, `mterm_code_review_diff`, `mterm_code_symbols`, `mterm_code_references`, `mterm_test_run`, `mterm_patch_apply_checked`, `mterm_git_worktree_create`.

**Durable jobs (5)**: `mterm_job_submit`, `mterm_job_status`, `mterm_job_logs`, `mterm_job_cancel`, `mterm_job_resume`.

## RDC Remote-only (9)

**Authenticated account/device management (5)**: `list_devices`, `who_am_i`, `get_tool_result`, `list_remote_tool_calls`, `shutdown`.

**Tool-call consent (1)**: `review_device_call`.

**Official support (3)**: `search_remote_support`, `read_remote_support_article`, `report_remote_support_outcome`.

`who_am_i` exposes `remote_calls_left_pct` when the connector's account is authenticated. `get_tool_result` and `list_remote_tool_calls` support resuming/probing remote calls without automatically retrying ambiguous side effects. These tools are part of the **Remote connector layer**, not automatically part of the local v0.3.9 npm package.

## Version improvements (0.3.1 → 0.3.9)

- Newer remote transport reliability, concurrency-sensitive telemetry attribution, and reconnect handling.
- Fixes related to MQTT wakeups, command-check on slow-starting PowerShell, and process termination.
- Behind a feature gate, local monthly call accounting exists in newer versions.
- The standard local npm **25-tool surface remains essentially stable**; new Remote connector account tools and MTerm specialized additions come from their respective wrappers.
- The latest release v0.3.9 is not evidence that ChatGPT can load-balance 4 different connected accounts automatically.
- A full API parity review must compare tool descriptions, input schemas, and behavioral tests in isolation rather than simply adding 0.3.9 binaries to the MTerm gateway.

## Recommended MTerm modernization order

1. Create a separate pinned 0.3.9 integration worktree for the shared gateway; preserve live 0.3.1 as rollback.
2. Diff schemas, annotations, cancellation, remote re-entry and process startup behavior.
3. Import selected upstream fixes with local MTerm specialized tools retained.
4. Run independent transport, permission, consent and concurrency regression tests.
5. Only then qualify an opt-in cutover. Do not overwrite the connected gateway during an active session.

## Usage tracking limitations

The GUI can now display manually imported **timestamped provider usage snapshots**, including a stale indicator and local history. It does **not** have a provider-authorized unattended `who_am_i` session or a programmatic connection to ChatGPT's linked accounts. Its local PID/credential checks are not equivalent to online/usage verification. Never scrape cookies or persist Remote OAuth tokens to implement usage polling. A supported provider integration is required for true automatic updates.

## Sources

- https://github.com/wonderwhy-er/DesktopCommanderMCP/releases
- https://github.com/wonderwhy-er/DesktopCommanderMCP/compare/v0.3.1...v0.3.9
- Installed local manifests and tool schemas were inspected during the audit.
