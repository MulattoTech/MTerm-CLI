# MTerm Fleet Activity - opt-in local MCP monitoring preview

MTerm already exposes standard MCP over stdio, independent of the model brand
or client application. Any MCP-compatible application can launch its own
MTerm server. This feature adds **opt-in local telemetry and a read-only
dashboard**; it does not embed or license another provider's AI model.

## One computer, multiple clients

Use a dedicated trusted root for each client. For example:

`node bin/mterm-cli.js mcp --stdio --root C:\Dev\ProjectA --fleet-dir C:\Tools\MTermFleet --client-label "Satelligence Qwen"`

Start another MCP instance with a different label/root, using the same
fleet directory:

`node bin/mterm-cli.js mcp --stdio --root C:\Dev\ProjectB --fleet-dir C:\Tools\MTermFleet --client-label "Claude Local"`

For an MCP client such as OpenHands, Claude Desktop, VS Code or a custom
MCP SDK agent, configure the **command**, **arguments** and **working directory**
using that client's documented stdio MCP connection interface. In a client
config these CLI arguments are ordinary strings; the example above is
illustrative, not a claim of tested live Qwen, Claude or VS Code registration.

The MCP server still defaults to read-only. `--allow-write` and `--allow-exec`
are independent, explicit capabilities; no fleet option grants them. The
fleet label is owner-supplied and does **not** prove the actual LLM provider.
The tool-side MCP client name is also self-reported, not authenticated.

## Local dashboard

Start the foreground read-only monitor separately:

`node bin/mterm-cli.js fleet dashboard --state-dir C:\Tools\MTermFleet --port 18735`

Open `http://127.0.0.1:18735/` on the same computer. The dashboard refreshes
approximately every 2.5 seconds, and exposes read-only JSON at
`http://127.0.0.1:18735/api/fleet`.

For a one-shot command-line snapshot:

`node bin/mterm-cli.js fleet status --state-dir C:\Tools\MTermFleet --json`

No network listener, daemon, browser, telemetry directory or model request is
started by normal `mterm-cli`, `mterm-cli --help` or MCP startup without
`--fleet-dir`. The dashboard is **not** exposed by the remote Cloudflare
gateway, and port 18735 is bound to **127.0.0.1 only**, with strict Host and
Origin checks, no cross-origin access, no write endpoints, a restrictive CSP
and no raw HTML injection from client-provided labels.

## What percentages actually mean

- **Active MCP instances**: instances with a recent heartbeat (<=15 seconds),
  not the count of all agents or applications running on the machine.
- **In-flight tool calls**: calls presently being handled inside the observed
  MTerm MCP process; not all possible background agent work.
- **Running owned jobs**: MTerm-owned process/isolated-session count from its
  existing ProcessService resource status, refreshed by the local heartbeat.
  It excludes external shells and other agent managers.
- **Tool categories**: read, write, process, Git, configuration, extensions,
  and other, classified by actual invoked MTerm tool name.
- **Percentages**: calls in a category divided by **total observed tool
  calls** within the selected instances and retained instance files. They are
  **not** model utilization, share of GPU/VRAM, tokens, work-completion
  percentage or financial usage.
- **Failures and recent tool names**: observed response status and bounded
  completion duration, not full arguments or returned file contents.
- **Provider/model token consumption, costs and capacity**: **not measured**.
  The dashboard reports null for token usage rather than inventing estimates.

Each opt-in instance records one short metadata file keyed by a random
instance identifier, periodically atomically replaced, and marked stopped
on clean shutdown. A crash produces a stale heartbeat instead of fake
online status. The reader refuses symlinked, malformed or oversized files
and caps the number of entries and recent events; retention for older runs
must be managed by the owner, not automatically deleted.

## Security and operational limits

The dashboard is intended for a **trusted single-user workstation**, not
a public authenticated Herdr replacement. Other local OS users with access
to the state directory or port may see activity metadata. Use a private
local state directory. Do not place it in a synced/public repository,
development tree, Cloudflare tunnel or shared network folder.

This preview cannot observe MTerm servers that were started without telemetry,
and cannot monitor external Codex, OpenHands or MJobs jobs unless they invoke
this opt-in MTerm instance. Client-provided names are labels, not identity
proofs. MTerm's default stdio mode stays model-agnostic; cross-platform
client connection instructions and actual model integration remain separate
from this telemetry qualification.

## Verification evidence

The initial feature includes deterministic telemetry, dashboard safety and
official MCP SDK round-trip tests, including **two distinct real MCP clients**
with separate process instances, observed allowed/denied tool calls and
category percentages. Source-specific tests also verify the ordinary
read-only MCP defaults and do not make model/API calls.

For future Herdr-style capabilities, the next work slices are authenticated
remote aggregation, project/agent/task associations, historical trends and
actual model/token usage adapters. None is asserted complete here.
