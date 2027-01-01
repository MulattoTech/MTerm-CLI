# Tool router for coding agents

`mcp --stdio --packs-only --router` keeps the approved [packs](ORCA_TOOL_PACKS.md) in an agent's tool list and adds one tool, `mterm_find_tool`, that finds and runs everything else. `packs route` names the pack tool that a job's text calls for. Both are plain rules: no model, no network, no extra dependency. Without these options nothing changes.

## Use

```text
node packs/upstream.mjs --name NAME --out ABS_FILE [--omit TOOL,TOOL] -- ABS_COMMAND [ARGS...]

mterm-cli mcp --stdio --packs-only --root ABS_DIR --pack-registry ABS_REGISTRY --allow-exec \
  --allow-pack test-logs --allow-pack pr-review --allow-pack orca \
  --router [--show-pack ID ...] [--upstream ABS_FILE]

mterm-cli packs route [--packs ID,ID] [--json] JOB_FILE      (- reads stdin)
```

- `--upstream` names one larger MCP server, such as a Desktop Commander gateway. `packs/upstream.mjs` starts it once and writes how to start it and which tools it has. Run it again when that server changes.
- `--show-pack` limits the list to some of the allowed packs. The others stay within reach of the finder.
- `mterm_find_tool` takes `q` (what you need) and answers with up to three tools and their inputs on one line each, or with the `gh` command for a GitHub question. It takes `tool` and `args` to run one.
- `packs route` prints one line to put in a job's text, or nothing when no pack clearly fits: `Start with the MCP tool mterm_pack_pr-review__bundle (repo=acme/app, pr=12).`

## Where the choice is made, and why

| Agent app                   | What it shows of a server's tools                                                       | 53 more tools cost, per request |
| --------------------------- | --------------------------------------------------------------------------------------- | ------------------------------- |
| Codex 0.180 (code mode)     | One line per server, cut after 84 characters of its instructions                        | nothing beyond that line        |
| Claude Code 2.1.358         | Tool names and the server's instructions; descriptions and inputs only after ToolSearch | about 450 tokens                |
| DeepSeek Harness 0.4.0-rc.2 | Every tool in full                                                                      | about 14,000 tokens             |

Read from saved chats of one computer and, for Claude Code, from a local stand-in API on 1 January 2027. Claude Code can be set to load all tools at once; then it costs as much as in the last row.

- **The list stays the same for a whole chat.** Changing it makes the app read the whole conversation again without the cache.
- **Rules name tools, they never hide them.** Most jobs that needed a pack did not say so in their text (see below), and a hidden pack saves about 220 tokens a request while a wrong guess costs a turn.
- **The server's first 84 characters say what the packs are for**, because that is all a Codex agent sees.
- **The larger server starts at the first call to one of its tools.** In the sample above, 1 of 1,885 Codex chats, none of 382 Claude chats and about 1 in 100 of 2,894 DeepSeek chats ever called one.

## Measured, without a model

1 January 2027, Windows, Node 24, a managed Desktop Commander gateway with 53 tools.

| What                                       | Result                                                                                                      |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------- |
| Size of the finder in the list             | 560 characters, about 140 tokens. The 53 tools it reaches: 62,600 characters                                |
| Start of the host                          | 326 ms with the router, 334 ms without                                                                      |
| First call to the larger server            | about 1 second, later calls 9 to 70 ms                                                                      |
| Memory                                     | 81 MB for the host; 294 MB more once the larger server runs                                                 |
| Finder, 30 questions used for tuning       | right tool first 29, listed 30                                                                              |
| Finder, 30 questions scored once           | right tool first 24, listed 28, missed 2                                                                    |
| `packs route`, 4,525 past jobs (tuned)     | `test-logs` right 67% of the times named, and found 27% of the jobs that needed it; `pr-review` 97% and 28% |
| `packs route`, 267 later jobs, scored once | `test-logs` 79% and 39%; `pr-review` 48% and 13%                                                            |

- A job "needed" a pack when its chat ran commands that the pack replaces: CI log downloads for `test-logs`, `gh pr view`, `gh pr diff` or the pulls API for `pr-review`. Most of those 2,869 `pr-review` chats only looked at a pull request while building something, which the rule does not try to catch.
- On the later jobs `pr-review` was named for 50 jobs, and 26 of them never ran such a command. Their text was not looked at, so that the score stays honest.
- There is no rule for the `orca` pack. Whether an agent looks up Orca commands could not be told from its job, and the pack is always listed.
- No agent has used the finder in a real job yet, and no tokens per finished job have been measured.

To repeat: `packs/bench/route-eval.mjs` and `packs/bench/finder-eval.mjs`. Past job texts stay on the computer they came from.

## Limits

- The larger server runs with the same rights as if the client had started it, and needs `--allow-exec`. The host adds no sandbox or approval of its own. Codex asks before a call, or refuses it, unless its approval setting lets it through.
- The upstream file holds a command and its arguments. Put no secrets in it.
- If the larger server cannot start or stops during a call, the answer says so and the packs keep working. A stopped call may have run, so nothing is repeated.
- Answers over 512 KiB are refused by the host.
