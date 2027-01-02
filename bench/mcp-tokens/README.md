# MCP token measurement scripts

The one-off scripts behind [docs/MCP_TOKEN_MEASUREMENTS.md](../../docs/MCP_TOKEN_MEASUREMENTS.md), kept as the
record of how the numbers were made. They are not part of the package, no test runs them, and they were written
for one Windows PC: check the paths at the top of a script before using it.

**Some start real agent chats that use a paid plan** (`short-texts/run.mjs`, `short-texts/copilot.mjs`,
`longer-waits/chat.mjs`, `longer-waits/batch.mjs`). Do not run them without the owner's yes.
`live-switch/Switch-ShortTexts.ps1` changes and restarts a live gateway.

| Folder | What is in it |
| --- | --- |
| `chat-analysis` | Reads local chat logs and prints counts by cause. The logs and their indexes stay local. |
| `short-texts` | The long against short tool text test and a size comparison of a saved tool list. |
| `longer-waits` | The waiting test. |
| `live-switch` | A reversible switch for the gateway setting, with a backup and an automatic undo. |
| `pack-checks` | Free checks of an installed pack entry, and readers for one chat's pack calls. |

`short-texts` expects the gateway's `lib/short-descriptions.mjs` and a runtime copy that are not in this folder.
