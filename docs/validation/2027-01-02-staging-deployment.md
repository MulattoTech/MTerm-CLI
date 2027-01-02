# 2027-01-02 staging deployment

Code-only update of `mterm-gateway-staging`, uploaded through the Cloudflare API on the owner's request.

| Item | Value |
| --- | --- |
| Source commit | `fb75a1f5f977531dab97659c25a3c0f53194c4bf` |
| Artifact SHA-256 | `7e95d3bb8bff853286c6daac060dd01ba5a8b8a3cc89be7686ee5b93a7a15651` |
| Worker version | `319d17ee-cf6e-4efc-9716-761970f2d747` |
| Deployment | `43072ad0-de83-40a8-bb18-03a9c13e3d97` at 100% |
| Previous version (rollback) | `88e1a5ff-ac1e-4b9a-a4c2-31ba32d6221e` |

Before the upload, all six modules matched the builder's output byte for byte. Existing bindings were
inherited; only `BUILD_SHA` changed. No migration was sent, and the `REGISTRY` Durable Object was kept.

Observed after the deployment: `/health` reported the source commit with `enabled: true` in `staging`,
both OAuth discovery documents answered 200, and an anonymous `/mcp` request was refused with 401.

Not observed: an authenticated tool call, a paired computer, or the latency effect of the new polling intervals.

## Authenticated check on `fb75a1f5`

The paired Windows agent was started in the foreground, read-only, on a folder holding one test file.
A one-off OAuth client listed the computer as online and read that file five times through `/mcp`
(611 to 2421 ms), then revoked its own access. The agent was then stopped.

The browser's Approve action was first refused with `origin_rejected`: the consent page's
`referrer-policy: no-referrer` made the browser send `Origin: null`. It succeeded after that tab's
policy was set to `same-origin`.

## Follow-up upload of the consent fix

| Item | Value |
| --- | --- |
| Source commit | `911e9da497855c67cfc4068619e93954cbad38a4` |
| Artifact SHA-256 | `16e2358f6b10f4297c517e406f3098189f4c3843751a206375afdb2ba3c6fb9c` |
| Worker version | `8409ef20-0a59-4f4f-9827-ced740517d28` |
| Deployment | `e6e184ed-bfb0-4b88-8d37-08c9ee03b376` at 100% |
| Previous version (rollback) | `319d17ee-cf6e-4efc-9716-761970f2d747` |

Only `gateway/security.mjs` changed. All six live modules matched the built source; `/health` reported
the commit, discovery answered 200 and anonymous `/mcp` was refused with 401. Approve has not been
clicked in a browser against this version.