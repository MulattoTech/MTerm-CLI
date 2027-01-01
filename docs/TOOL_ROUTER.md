# Tool router for coding agents

`mcp --stdio --packs-only --router` keeps the approved [packs](ORCA_TOOL_PACKS.md) in an agent's tool list and adds one tool, `mterm_find_tool`, that finds and runs everything else. `packs route` names the pack tool that a job's text calls for. Both are plain rules: no model, no network, no extra dependency. Without these options nothing changes.

## Use

```text
node packs/upstream.mjs --name NAME --out ABS_FILE [--omit TOOL,TOOL] -- ABS_COMMAND [ARGS...]

mterm-cli mcp --stdio --packs-only --root ABS_DIR --pack-registry ABS_REGISTRY --allow-exec \
  --allow-pack test-logs --allow-pack pr-review --allow-pack orca \
  --router [--show-pack ID ...] [--upstream ABS_FILE]

mterm-cli packs route [--packs ID,ID] [--repo OWNER/NAME] [--dir ABS_CHECKOUT] [--codex|--json] JOB_FILE      (- reads stdin)
```

- `--upstream` names one larger MCP server, such as a Desktop Commander gateway. `packs/upstream.mjs` starts it once and writes how to start it and which tools it has. Run it again when that server changes.
- `--show-pack` limits the list to some of the allowed packs. The others stay within reach of the finder.
- `mterm_find_tool` takes `q` (what you need) and answers with up to three tools and their inputs on one line each, or with the `gh` command for a GitHub question. It takes `tool` and `args` to run one.
- With `--router` the packs' tools get short names without dashes, such as `ci_failures`, `pr_review` and `orca_help`. Codex turns a dash into an underscore in its code, so a job that named `mterm_pack_pr-review__bundle` made it fail on the first try.
- `packs route` prints one line to put in a job's text, or nothing when no pack clearly fits: `Start with the MCP tool pr_review (repo=acme/app, pr=12).` With `--codex` the line is the call itself, for a server that the client calls `mterm`: `Start with exec, no lookup needed, the name and inputs are complete: text((await tools.mcp__mterm__pr_review({repo:"acme/app",pr:12})).content[0].text)`. `--repo` is used when the job's text names no repository.
- With `code` or `github` among `--packs`, it adds the standing sentence that names `code_read` and `github_read`, the same for every job: after the call for the job, or alone when no call fits. Agents mostly ignored these two packs when they were only listed ([runs](ORCA_TOOL_PACKS.md)). `--dir` puts the checkout's path into it; without it the agent fills in `ABS_CHECKOUT`. The default packs are `test-logs`, `pr-review` and `orca`, so nothing is added unless you name the two.

## Where the choice is made, and why

| Agent app                   | What it shows of a server's tools                                                       | 53 more tools cost, per request |
| --------------------------- | --------------------------------------------------------------------------------------- | ------------------------------- |
| Codex 0.180 (code mode)     | One line per server, cut after 84 characters of its instructions                        | nothing beyond that line        |
| Claude Code 2.1.358         | Tool names and the server's instructions; descriptions and inputs only after ToolSearch | about 450 tokens                |
| DeepSeek Harness 0.4.0-rc.2 | Every tool in full                                                                      | about 14,000 tokens             |

Read from saved chats of one computer and, for Claude Code, from a local stand-in API on 1 January 2027. Claude Code can be set to load all tools at once; then it costs as much as in the last row.

- **The list stays the same for a whole chat.** Changing it makes the app read the whole conversation again without the cache.
- **Rules name tools, they never hide them.** Most jobs that needed a pack did not say so in their text (see below), and a hidden pack saves about 220 tokens a request while a wrong guess costs a turn.
- **The server's first 84 characters hold the calls themselves**, because that is all a Codex agent sees: `Before gh/git: ci_failures({repo,run}), pr_review({repo,pr}), orca_help({q}).` Without the name and the inputs it looks them up first, and every request reads the whole chat again, from about 25,000 tokens up.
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
| `packs route`, 4,525 past jobs (tuned) | `test-logs` named for 91, right 80% of them; `pr-review` named for 512, right 98% |
| `packs route`, 267 later jobs (tuned) | `test-logs` named for 23, right 87%; `pr-review` named for 3, right 2 |
| `packs route`, 689 other jobs, scored once | `test-logs` named for 6, right 5; `pr-review` named for 18, right 16. Nothing named for 665 |

- A job "needed" a pack when its chat ran commands that the pack replaces: CI log downloads for `test-logs`, `gh pr view`, `gh pr diff` or the pulls API for `pr-review`. Most of those 2,869 `pr-review` chats only looked at a pull request while building something, which the rule does not try to catch.
- The first version named `pr-review` for 50 of the 267 later jobs and was right for 24. Most of the others were reviews of a candidate that existed only on the computer, or reviews told to stay away from GitHub, where the pack doesn't fit. Three were jobs that publish or repair a pull request. The rules now look at the job's opening only, and stay silent for all of these.
- The 689 other jobs are Claude and Antigravity chats from 12 to 31 December that neither tuning nor an earlier score had read. The first version was right for 29 of 43 `pr-review` and 5 of 8 `test-logs` names there.
- The rules speak for few jobs on purpose. They found 7% of the jobs that looked at a pull request in those 689 and 5 of the 23 that read CI logs.
- There is no rule for the `orca` pack. Whether an agent looks up Orca commands could not be told from its job, and the pack is always listed.

## First look with agents

1 January 2027, outside any agent host, one run per setup, so a first look and not proof. Same two jobs, answer keys and scoring as in [the pack runs](ORCA_TOOL_PACKS.md). No job named a tool. "Without" means no MTerm tools at all.

| Job, app                       | Input tokens with router | without | Seconds  | Right answers of 12 | Pack used |
| ------------------------------ | ------------------------ | ------- | -------- | ------------------- | --------- |
| Failed CI run, Codex (Luna)    | 411k                     | 507k    | 63 vs 82 | 12 vs 12            | yes       |
| Failed CI run, Claude (Haiku)  | 424k                     | 574k    | 24 vs 38 | 12 vs 12            | yes       |
| PR review, Codex (Luna)        | 250k                     | 310k    | 52 vs 53 | 9 vs 8              | no        |
| PR review, Claude (Haiku)      | 424k                     | 479k    | 23 vs 36 | 12 vs 11            | yes       |

- The Codex review ignored the pack, so its difference is chance. Both Codex reviews missed the newest verdict, which the pack shows.
- Codex downloaded the whole CI log before it called the pack.
- A ninth chat ran the Codex review again with the `packs route` line in its job. It started with the pack, called `test-logs` too, and got 12 of 12 with the newest verdict, in 49 seconds and with 336k input tokens, 8% more than without the router.
- Where Codex lost its gain: it read the whole CI log before the pack, the line in the job used a name that fails in its code (twice in the ninth chat), and the review needed a second pack for the failing test. Since then the names and the line changed, and the `pr-review` bundle holds the failing tests, shortens commit ids in prose and keeps only the findings of an old refusal. For the same pull request it is 20,300 characters instead of 22,500, with the whole source diff instead of part of it and the failing test in it. These changes are checked against a stand-in model only.
- Not measured: DeepSeek with the router, and the larger server behind the finder.

To repeat: `packs/bench/route-eval.mjs` and `packs/bench/finder-eval.mjs`. Past job texts stay on the computer they came from.

## Limits

- The larger server runs with the same rights as if the client had started it, and needs `--allow-exec`. The host adds no sandbox or approval of its own. Codex asks before a call, or refuses it, unless its approval setting lets it through.
- The upstream file holds a command and its arguments. Put no secrets in it.
- If the larger server cannot start or stops during a call, the answer says so and the packs keep working. A stopped call may have run, so nothing is repeated.
- Answers over 512 KiB are refused by the host.
