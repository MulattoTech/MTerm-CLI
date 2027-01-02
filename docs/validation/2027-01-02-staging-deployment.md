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
