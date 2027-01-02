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

| What                                       | Result                                                                                      |
| ------------------------------------------ | ------------------------------------------------------------------------------------------- |
| Size of the finder in the list             | 560 characters, about 140 tokens. The 53 tools it reaches: 62,600 characters                |
| Start of the host                          | 326 ms with the router, 334 ms without                                                      |
| First call to the larger server            | about 1 second, later calls 9 to 70 ms                                                      |
| Memory                                     | 81 MB for the host; 294 MB more once the larger server runs                                 |
| Finder, 30 questions used for tuning       | right tool first 29, listed 30                                                              |
| Finder, 30 questions scored once           | right tool first 24, listed 28, missed 2                                                    |
| `packs route`, 4,525 past jobs (tuned)     | `test-logs` named for 91, right 80% of them; `pr-review` named for 512, right 98%           |
| `packs route`, 267 later jobs (tuned)      | `test-logs` named for 23, right 87%; `pr-review` named for 3, right 2                       |
| `packs route`, 689 other jobs, scored once | `test-logs` named for 6, right 5; `pr-review` named for 18, right 16. Nothing named for 665 |

- A job "needed" a pack when its chat ran commands that the pack replaces: CI log downloads for `test-logs`, `gh pr view`, `gh pr diff` or the pulls API for `pr-review`. Most of those 2,869 `pr-review` chats only looked at a pull request while building something, which the rule does not try to catch.
- The first version named `pr-review` for 50 of the 267 later jobs and was right for 24. Most of the others were reviews of a candidate that existed only on the computer, or reviews told to stay away from GitHub, where the pack doesn't fit. Three were jobs that publish or repair a pull request. The rules now look at the job's opening only, and stay silent for all of these.
- The 689 other jobs are Claude and Antigravity chats from 12 to 31 December that neither tuning nor an earlier score had read. The first version was right for 29 of 43 `pr-review` and 5 of 8 `test-logs` names there.
- The rules speak for few jobs on purpose. They found 7% of the jobs that looked at a pull request in those 689 and 5 of the 23 that read CI logs.
- There is no rule for the `orca` pack. Whether an agent looks up Orca commands could not be told from its job, and the pack is always listed.

## First look with agents

1 January 2027, outside any agent host. Every job has 12 questions whose answers were written down before any chat. "Hint" means the job's text ends with the line that `packs route` prints for it. "Without" means no MTerm tools at all. Low effort, full local access, one chat at a time.

Two jobs that no tuning had seen, a failed CI run and a pull request to review. One run per setup, except three per setup for GPT-6 Luna in Codex and two on the failed run for Claude Haiku (averages), so a single row is a first look and not proof.

| Model                  | Failed CI run, input tokens with hint | without         | Change | PR review with hint | without | Change |
| ---------------------- | ------------------------------------- | --------------- | ------ | ------------------- | ------- | ------ |
| Codex, GPT-6.3 Astra   | 141k                                  | 188k            | -25%   | 82k                 | 136k    | -40%   |
| Codex, GPT-6.2 Astra   | 154k                                  | 172k            | -11%   | 87k                 | 209k    | -58%   |
| Codex, GPT-6.2 Sol     | 159k                                  | 152k            | +4%    | 118k                | 216k    | -45%   |
| Codex, GPT-6.1 Terra   | 155k                                  | 284k            | -45%   | 142k                | 174k    | -18%   |
| Codex, GPT-6.1 Sol     | 153k                                  | 524k            | -71%   | 113k                | 290k    | -61%   |
| Codex, GPT-6 Astra     | 124k                                  | 356k            | -65%   | 113k                | 235k    | -52%   |
| Codex, GPT-6 Sol       | 213k                                  | 292k            | -27%   | 112k                | 232k    | -52%   |
| Codex, GPT-6 Luna      | 231k                                  | 667k            | -65%   | 102k                | 348k    | -71%   |
| Codex, GPT-5.6 Luna    | 309k                                  | 1,081k (at cap) | -71%   | 174k                | 597k    | -71%   |
| Copilot, GPT-6 Luna    | 287k                                  | 587k            | -51%   | 191k                | 344k    | -45%   |
| Claude Haiku 5.5       | 289k                                  | 417k            | -31%   | 156k                | 305k    | -49%   |
| Claude Sonnet 5.6      | 266k                                  | 316k            | -16%   | 156k                | 223k    | -30%   |
| Claude Opus 5.6        | 212k                                  | 180k            | +18%   | 152k                | 178k    | -15%   |
| Gemini 4 Hydrogen, agy | 150k                                  | 166k            | -10%   | 100k                | 120k    | -17%   |
| Gemini Helium, agy     | 151k                                  | 151k            | 0%     | 92k                 | 77k     | +19%   |

- Every chat with the hint used the pack. On the review every counted answer was right in both setups. On the failed run GPT-6 Luna got 12, 11 and 10 of 12 with the hint, against 11, 12 and 12 without: the pack printed one error six times and cut off the end of a different failure, where its error code stood. All other models got 12 with the hint; three without it got 11.
- That is fixed: a repeated failure is shown once, each failed job gets its part of the room, and a failure that does not fit keeps the line that raised it and the start of each error. On 60 past failed runs the old build showed 81 of 106 distinct errors and the new one shows all 106, in 17% less text (no model, `test-logs` answers of at most 12,000 characters).
- With the fix, the same failed run again with GPT-6 Luna: 12 and 12 of 12, 141k tokens each, 79% fewer than without. A new and harder run with four failed shards: 11 and 12 of 12 and 476k tokens on average with the hint, 11 of 12 and 873k in one chat without. The answer that one chat missed stood in the pack's output.
- One question of the review job does not count: GitHub holds no verdict on that pull request, but its description claims one, so two answers are fair. `pr_review` now quotes such a claim.
- The eight larger and older Codex models together: 54% fewer input tokens on the failed run and 55% fewer on the review. Seconds fell by 37 to 60% on the review and by 0 to 59% on the failed run.
- Little or no gain where a model already needs only four or five requests (GPT-6.2 Sol and Claude Opus on the failed run), and for Gemini in agy. agy reads a tool's description file before the first call and puts answers over about 10,000 characters in a file that it then opens, which costs two more steps.
- Without the hint, listing the packs is weaker: 21% fewer tokens on a failed run and no gain on a review in Codex with GPT-6 Luna, one run each. The line has to reach the job.
- Earlier jobs, on which the packs were then improved: GPT-6 Luna 47% and 27% fewer on two failed runs, 53% fewer on a review. One chat with Claude Haiku used 23% more, because it searched the whole project for the functions of the failing test. The pack now names the modules they come from.
- Not measured then: DeepSeek with the router and the finder (measured on 2 January, see [runs](ORCA_TOOL_PACKS.md)), the router inside Orca, and a full larger server behind the finder with an agent.

To repeat: `packs/bench/route-eval.mjs` and `packs/bench/finder-eval.mjs`. Past job texts stay on the computer they came from.

## Limits

- The larger server runs with the same rights as if the client had started it, and needs `--allow-exec`. The host adds no sandbox or approval of its own. Codex asks before a call, or refuses it, unless its approval setting lets it through.
- A harness's own sandbox does not cover what the finder runs. With a shell or file tool in the upstream list, an agent can leave its sandbox through the finder. Leave such tools out with `--omit` unless you mean to allow that.
- The upstream file holds a command and its arguments. Put no secrets in it.
- If the larger server cannot start or stops during a call, the answer says so and the packs keep working. A stopped call may have run, so nothing is repeated.
- Answers over 512 KiB are refused by the host.
