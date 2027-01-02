# Tool packs for coding agents

Five optional packs ([ABI 1](OPTIONAL_PACKS.md)) that answer in one short call what agents otherwise piece together from `gh`, `git`, `rg`, full logs and `orca --help`. They need no model, no index and no extra dependency, and any agent that speaks MCP or has a shell can call them. They are examples to build locally: nothing here is installed in a client or switched on by default.

| Pack        | Tool             | Answers                                                                                                                                                   |
| ----------- | ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `test-logs` | `failures`       | Why a PR, run or job failed: only the failing tests with their assertion and place.                                                                       |
| `github`    | `read`           | Issues and PRs by number, several in one request: issue text, linked PRs and newest comments; PR state, checks with job ids, merge queue, latest verdict. |
| `pr-review` | `bundle`         | What a reviewer needs: PR text, linked issue, earlier verdicts, open threads, changed files, then the diff in pages.                                      |
| `code`      | `read`, `impact` | Several files, line ranges, definitions with their users and text searches in one call; what a change can break and which tests to run.                   |
| `orca`      | `help`           | One Orca fact with its source and the version it was checked on, or "no good match". `q="brief ROLE"` gives the facts to hand a worker before it starts.  |

Every answer that is cut says what was left out and how to get it.

## Build and use

Needs Node.js 24 and, for the two GitHub packs and CI logs, a signed-in `gh`.

```text
npm ci && npm run build:code
node packs/build.mjs --out ABS_DIR [--corpus ABS_ORCA_KNOWLEDGE_DIR] [--orca ABS_ORCA_CLI] [--packs test-logs,pr-review,orca]
```

That writes the pinned packs, a registry, a shell launcher, and one client file per job into `ABS_DIR`. [`packs/examples`](../packs/examples) shows each client file with its paths left open. `--packs` leaves the other packs out of the build and of every client file.

| Job      | Packs                              | Tools |
| -------- | ---------------------------------- | ----- |
| `build`  | code, test-logs, orca              | 4     |
| `review` | pr-review, code, test-logs         | 4     |
| `fix-ci` | test-logs, github, code            | 4     |
| `lead`   | orca, github                       | 2     |
| `codex`  | code, pr-review, test-logs, github | 6     |

```text
claude --strict-mcp-config --mcp-config ABS_DIR/clients/review.mcp.json --allowedTools mcp__mterm
ABS_DIR/mterm-pack pr-review bundle repo=OWNER/REPO pr=12
```

For a Codex worker, add `clients/review.codex.toml` to the worker's own config. For your own Codex, copy `clients/codex.codex.toml` to `mterm.config.toml` in the Codex home folder and start it with `codex -p mterm`: Codex lays that profile over the normal settings, so plain `codex` stays as it was. Deleting the file undoes it. This file starts the host with `--router` ([tool router](TOOL_ROUTER.md)), because Codex cannot call a tool by a name with dashes: here the tools are `code_read`, `code_impact`, `github_read`, `pr_review`, `ci_failures` and the finder. Checked with Codex CLI 0.180.0 and a stand-in model: listed with the profile, absent without it, and a call comes back in full access and in its sandbox. For DeepSeek Harness, pass `--patch ABS_DIR/clients/review.dsh.yml`. Agents without MCP can use the launcher from any shell.

`--packs-only` starts an MCP host that lists only the allowed packs' tools and answers in plain text. It cannot be combined with the native tool options. `mterm-cli packs call` runs one tool from a shell with the same pins and approval as the host.

**Keep the agent's other tools few, and name the pack tool in the task.** With about 52 tools, agents chose the packs by themselves in every run. With 175, they ignored packs that were only listed. One line in the task helps either way: `Start with the tool mterm_pack_test-logs__failures.`

**Give a worker its facts before it starts.** The launcher can write them into the task file, which saves the turns a worker would spend looking them up:

```text
mterm-pack orca help "q=brief review" >> spec.md
mterm-pack pr-review bundle repo=OWNER/REPO pr=12 >> spec.md
```

## The orca pack's facts

Built in, all from Orca's MIT-licensed CLI help and bundled guides, or from the corpus's own cards: 492 commands, 26 orchestration guide sections, 9 checked facts and 14 job recipes. A test compares every recipe with the captured commands and flags.

With `--orca`, the build asks the Orca on this computer for its own command list (`orca agent-context --json`, offline) and uses that instead. It stops if that Orca would refuse a command or flag in a recipe. Commands that Orca leaves out of its list, and the guide text, stay from the pinned version and say so. Build again after an Orca update: until then every answer starts with a warning.

With `--corpus`, the pack also reads a local copy of the Orca knowledge corpus through the index that the corpus builds itself (2,378 sections in the copy tested). That copy stays where it is: website captures have no licence of their own, so none are shipped. The pack refuses the corpus once its manifest differs from the one it was built against, and skips any file whose hash differs.

Each answer names its source and the Orca version it was checked on. The pack reads the installed version from the app's package file without starting Orca, and warns when the two differ. It gives one answer only when that answer accounts for the whole question and nothing else fits as well. Otherwise it says so and lists the closest jobs and commands, the likeliest with their usage, or says that it has no good match. A question about several jobs gets each one that is clear by itself.

`node packs/orca-data.mjs` regenerates the built-in facts from a newer corpus.

## Changed on 1 January 2027: `code` and `github`

Counted in 4,166 past chats of one project: reading and searching code is 42 to 50% of a worker's input tokens, checking GitHub 4 to 6%. So `code` was rebuilt around what agents type: searches for several words at once, and files and line ranges, several per step.

- `read` takes up to 30 of these in one call, also as agents spell them (`a.py:save`, `def save`), and shares its room so that small ones leave theirs to large ones. `about="words"` gives only the matching functions or sections of a long file and lists the rest by line range. A search names the function around every hit with its extent, so the next read can ask for exactly that.
- An earlier draft also printed the functions that held the hits. On 60 past searches they covered 7% of what the agents read next, so that was dropped.
- `symbol` and `search` are gone; `read` does both.
- `github` reads issues too. 24 past reads of issues and PRs took 30,442 tokens, the pack's answers for the same numbers 4,452. Some of those reads asked for a PR's text or file list, which this pack leaves to `pr-review`, so the two are not fully alike.

## Measured, without a model

The `code` and `github` rows below are for the version before that change.

Output tokens (`o200k_base`, pack answers in MCP wire form) on real pull requests and logs of one large repository, 31 December 2026. "Careful" is what recorded agent sessions type, with their filters. **These are output sizes; the next section has real runs.**

| Pack        | Against the careful way                                                                   | Calls                  | Where it loses                                                                                                                         |
| ----------- | ----------------------------------------------------------------------------------------- | ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `test-logs` | 64 to 91% less, 11 runs                                                                   | 1 instead of 2         | None found. In 46 logs, all 39 failing test names were kept.                                                                           |
| `github`    | 86 to 98% less than view, checks and comments                                             | 1 instead of 3 or more | A hand-written `jq` query: 45 to 54% less for one or five PRs, 5% more for the open list. Only the head commit: 111 tokens against 26. |
| `pr-review` | 65 to 89% less for everything before the diff, 8 PRs                                      | 1 instead of 4         | Reading every changed line as well: 7 to 66% less, and 2% more on a 6,800-line PR (12 pages against 4 commands).                       |
| `code`      | `symbol` 11 to 83% less in 5 of 6, `search` 15 to 75%, `impact` 2 to 87%                  | 1 instead of 1 to 3    | One `symbol` was 14% larger. A file outline was tried and dropped: it saved nothing against a grep for definitions.                    |
| `orca`      | 19 to 87% less than the one right `--help`, 11 cases; 94 to 99% less than the whole guide | 1                      | An unsure answer lists several commands and can cost a second look.                                                                    |

The first version of the `orca` pack named a wrong command in 14 of 30 new questions, so it was changed to give one answer only when sure. The model runs below then showed what agents really ask, and the pack was changed again on 1 January 2027: it knows its jobs by the names it lists, answers every part of a question, and tells the agent in every answer to fill in the ids it was given.

| Questions                                    | Version | Right | Right, among a few | No answer | Wrong |
| -------------------------------------------- | ------- | ----- | ------------------ | --------- | ----- |
| 56 that agents asked in the runs             | before  | 6     | 30                 | 20        | 0     |
|                                              | now     | 56    | 0                  | 0         | 0     |
| 30 written after that change, scored once    | before  | 4     | 7                  | 19        | 0     |
|                                              | now     | 10    | 11                 | 9         | 0     |
| All 364 in `packs/bench/orca-questions.json` | before  | 112   | 180                | 72        | 0     |
|                                              | now     | 194   | 145                | 25        | 0     |

The pack was tuned on most of these questions, so only the second row shows how it does on new ones.

Five tools add about 900 tokens to every turn; the 53 native tools add about 16,000.

Claude Code and DeepSeek Harness were started with all four job files and Codex with two, each against a local stand-in model. Other clients are not tested.

To repeat: `packs/bench/compare.mjs`, `packs/bench/orca-compare.mjs`, `packs/bench/count-tokens.py` and `packs/bench/orca-eval.mjs`. `packs/bench/runs` holds fixed jobs for runs with a model: it writes the task files, scores the answers against a key and logs tokens, time and cost.

## Measured with a model

The runs under the other headings: one low-cost model in one agent app, in Orca, on three fixed jobs of 12 questions each, scored against a fixed key. Tokens count input (cached input included) and output. Two or three runs per setup is a small sample, and neither the model nor the app is the one that used most tokens before.

### `code` and `github` with Codex and Claude: 20 runs, 1 January 2027

Outside any orchestrator, on two fixed read-only jobs of 12 questions that neither pack was tuned on: trace one feature through a large repository (`pause` in `packs/bench/runs/code-jobs.json`), and collect the state of five PRs and two issues (that job is not in this repository). Codex ran GPT Luna and Claude ran Haiku, both at low effort. "Pack" means the packs plus the line below in the job; "without" means neither. Input tokens include cached ones.

| Job, app                | Without          | Pack             | Input tokens | Seconds       | Right answers of 12                 |
| ----------------------- | ---------------- | ---------------- | ------------ | ------------- | ----------------------------------- |
| Trace code, Codex       | 552k, 495k, 299k | 260k, 285k, 346k | 34% less     | 61 against 42 | 12, 12, 10 against 12, 12, 10       |
| Trace code, Claude      | 536k, 653k, 744k | 358k, 310k, 294k | 50% less     | 27 against 22 | all 12                              |
| State on GitHub, Codex  | 259k, 283k       | 172k, 229k       | 26% less     | 71 against 39 | 7 and 11 without, 12 and 12 with it |
| State on GitHub, Claude | 281k, 223k       | 121k, 122k       | 52% less     | 38 against 12 | all 12                              |

- **The packs have to be named.** In four earlier runs they were only listed, and three of the four ignored them. This line, the same for every job, is what the runs above had (Claude's version names the tools without the `exec` form). `mterm-cli packs route --packs ...,code,github --dir ABS_CHECKOUT [--codex] JOB_FILE` prints it, after the call for the job when one fits ([tool router](TOOL_ROUTER.md)):

```text
Two calls replace most of rg, Get-Content and gh here. Use them in exec as they stand, no lookup needed:
text((await tools.mcp__mterm__code_read({dir:"ABS_CHECKOUT",want:["some_function","Class.method","a/b.py:40-90","a/b.py","one_text|other_text"]})).content[0].text) finds and reads code. Put every name, text and range you want to know next into one want list, and ask for nothing twice.
text((await tools.mcp__mterm__github_read({repo:"OWNER/NAME",numbers:[12,34]})).content[0].text) gives state, checks, newest verdict and text of any pull requests and issues. It reads the newest comments and reviews for that, so there is no need to check it with gh.
```

- In one of the three Codex pairs on code the pack run used more tokens (346k against 299k).
- The 7 of 12 were five commit ids given with 7 characters instead of the 8 asked for. The other miss without the pack was a wrong verdict.
- On one of the two jobs used for tuning, `gates`, an earlier version of the `code` pack saved nothing: Codex used 403k with it and 357k without, Claude about the same. The pack was changed after that, and that job was not run again.
- These are lookups, not whole worker jobs, in one repository and with two or three runs per setup. In past chats GitHub checks were 4 to 6% of a worker's input, so that saving moves a whole job by little.
- After these runs the pack was changed to take 30 wishes per call instead of 12, because one Codex run lost a request on that limit.

### `code` with DeepSeek: 18 runs, 2 January 2027

DeepSeek Harness with `deepseek-flash`, outside Orca. Two read-only jobs, three rounds, three setups: no packs; the `code` pack listed; the same with "Start with the tool mterm_pack_code__read." in the job. Only the `code` pack was on, under its long names, without the router, from the build before the link and `core.fsmonitor` fix. Means of six runs:

| Setup       | Input tokens | Not from cache | Output | Requests | Seconds | Cost    | Score |
| ----------- | ------------ | -------------- | ------ | -------- | ------- | ------- | ----- |
| No packs    | 224k         | 31k            | 2.8k   | 7.5      | 15      | $0.0070 | 72/72 |
| Pack listed | 248k         | 37k            | 2.8k   | 7.3      | 15      | $0.0079 | 72/72 |
| Pack named  | 261k         | 28k            | 3.6k   | 9.0      | 21      | $0.0070 | 71/72 |

- Listed only, 0 of 6 runs used the pack. Named, 6 of 6 did.
- With the pack named, DeepSeek did not gain: 17% more input tokens, 11% fewer that missed the cache, 35% more time and the same cost. One run named a hashing helper where the key asks for the function that builds the route key.
- Runs of one setup differ widely (109k to 436k input tokens on one job), so small differences mean nothing here.
- Not measured in these 18: the `github` pack, the routed call and the standing sentence with DeepSeek. The runs below cover them.

### All five packs with the router, DeepSeek: 16 runs, 2 January 2027

DeepSeek Harness with `deepseek-flash`, outside Orca, packs built from `5f1998d`. Four read-only jobs, two rounds, two setups: no MTerm tools; all five packs behind the router, with the lines that `packs route` prints at the top of the job. Means of two runs:

| Job                          | Input tokens, no packs | With packs | Change | Seconds   | Score, of 24 |
| ---------------------------- | ---------------------- | ---------- | ------ | --------- | ------------ |
| Trace a feature in the code  | 273k                   | 156k       | -43%   | 28 to 23  | 24 to 24     |
| Handover from GitHub         | 324k                   | 95k        | -71%   | 73 to 30  | 24 to 24     |
| Find why CI failed and where | 556k                   | 99k        | -82%   | 55 to 26  | 24 to 24     |
| Review a pull request        | 486k                   | 502k       | +3%    | 99 to 113 | 24 to 23     |
| All, per run                 | 410k                   | 213k       | -48%   | 64 to 48  | 96 to 95     |

- The review is a miss: no fewer tokens, slower, and one answer of 24 wrong. Its output was also larger, and its cost a third higher.
- Off-peak estimate: $0.16 for all 16.
- Two jobs and two rounds say little about any one pack. The 18 runs above, of the `code` pack alone, showed no gain.

### The finder with DeepSeek: 4 runs, 2 January 2027

Same setup with `--upstream`, its list cut to four math and three read-only code tools. A job that asks for four exact figures. Both runs whose job said to use a math tool found one through `mterm_find_tool` and got 4 of 4. Of the two whose job only said the figures must be checked, one did the same. The other never reached the finder: DeepSeek's Windows sandbox could not set permissions on the checkout, its request for full access was refused, and it wrote no answer. Off-peak estimate: $0.012.

To repeat runs like these, in `packs/bench/runs`: `prepare-router.mjs` writes the setups for the jobs in `router-jobs.json` (your own checkouts of the named commits), `stand-in.mjs` rehearses one against a stand-in model for free, `acp-series.mjs` runs them through `acp.mjs` with a cost cap, and `summary.mjs` compares them.

### With few other tools: 24 runs, 1 January 2027

Each agent started with 52 tools and about 14,600 tokens. The packs added 2 or 5 tools and 600 to 1,400 tokens.

| Job                              | Setup                  | Tokens per run (3 runs) | Mean change | Seconds per run |
| -------------------------------- | ---------------------- | ----------------------- | ----------- | --------------- |
| Find why CI failed               | no packs               | 810k, 525k, 1,019k      |             | 51, 48, 51      |
|                                  | packs listed           | 585k, 331k, 337k        | 47% less    | 44, 34, 43      |
|                                  | tool named in the task | 284k, 260k, 383k        | 61% less    | 28, 27, 44      |
| Review a pull request            | no packs               | 271k, 398k, 241k        |             | 22, 33, 28      |
|                                  | packs listed           | 114k, 154k, 117k        | 58% less    | 17, 23, 13      |
|                                  | tool named in the task | 124k, 153k, 188k        | 49% less    | 14, 19, 31      |
| Answer 12 Orca questions as lead | no packs               | 3,799k, 2,687k, 3,389k  |             | 276, 193, 198   |
|                                  | tool named in the task | 1,855k, 1,451k, 1,019k  | 56% less    | 147, 142, 119   |

- In every setup with packs, the agent called them in every run, listed or named. The difference between listed and named is too close to call.
- With the tool named, each run used fewer tokens than every run without packs. With packs only listed, that also holds for the review, and for two of three CI runs.
- `test-logs` and `pr-review`: all 18 runs got 12 of 12. Both packs were used in every review, so they share that saving.
- `orca`: without the pack 11, 11 and 12 of 12; with it 3, 12 and 11. In the run with 3, all 12 commands were right, but the agent wrote `<dispatch_id>` where the task had given the id, and the key does not accept that. These runs used the `orca` pack before the change described above; the next section has it after.
- `github` and `code` were each called three times or less, so these runs do not prove them; the 20 runs above do that.

### The changed orca pack: 9 runs, 1 January 2027

The same Orca job, key, model and 52 other tools as in the 24 runs. All 9 runs got 12 of 12; the three without packs got 11, 11 and 12.

| Setup                            | Tokens per run         | Mean change | Seconds per run |
| -------------------------------- | ---------------------- | ----------- | --------------- |
| no packs, from the 24 runs       | 3,799k, 2,687k, 3,389k |             | 276, 193, 198   |
| tool named in the task           | 184k, 257k, 361k       | 92% less    | 31, 49, 63      |
| pack listed                      | 811k, 275k, 196k       | 87% less    | 102, 52, 32     |
| pack listed, earlier description | 2,860k, 4,241k         | 8% more     | 181, 185        |

- With the earlier description, which mentioned Orca's own skills only near its end, both agents loaded three of those skills and never called the pack. The description now starts with what the tool replaces, and all three agents called it.
- One more run with the tool named used a build without the last edits: 417k tokens, 87 seconds.
- The pack was tuned on questions that agents asked in this same job, so a different Orca job will probably save less.

### With 175 other tools: 18 runs, 31 December 2026 and 1 January 2027

Each agent started with about 72,000 tokens, read again on every request. Every run got 12 of 12.

| Job                              | Setup                  | Runs | Tokens per run | Mean change | Seconds per run |
| -------------------------------- | ---------------------- | ---- | -------------- | ----------- | --------------- |
| Find why CI failed               | no packs               | 2    | 1,432k, 2,122k |             | 53, 69          |
|                                  | packs listed           | 1    | 1,557k         | 12% less    | 51              |
|                                  | tool named in the task | 2    | 729k, 934k     | 53% less    | 27, 42          |
|                                  | facts in the task      | 2    | 972k, 1,449k   | 32% less    | 27, 45          |
| Review a pull request            | no packs               | 2    | 806k, 818k     |             | 42, 35          |
|                                  | packs listed           | 1    | 1,075k         | 32% more    | 47              |
|                                  | tool named in the task | 2    | 488k, 708k     | 26% less    | 17, 33          |
|                                  | facts in the task      | 1    | 706k           | 13% less    | 32              |
| Answer 12 Orca questions as lead | no packs               | 2    | 5,228k, 4,086k |             | 258, 188        |
|                                  | tool named in the task | 2    | 8,335k, 3,204k | 24% more    | 338, 131        |
|                                  | facts in the task      | 1    | 2,998k         | 36% less    | 131             |

Packs that were only listed were ignored. The review run with listed packs used an earlier wording of the host's instructions.

## Naming the pack call in real jobs: 1 January 2027

Codex workers that Orca started for one private repository, building and reviewing pull requests. Read from their chat files after each run. These are observations from real work, not a controlled test: the job texts, the models and the test runner also changed between the runs. The packs were the installed ones, built before `code` and `github` were rebuilt.

| Run | Job text             | Jobs | Pack calls | Jobs with no pack call |
| --- | -------------------- | ---- | ---------- | ---------------------- |
| A   | Named no pack call   | 29   | 3          | 27                     |
| B   | Named the exact call | 20   | 44         | 0                      |
| C   | Named the exact call | 8    | 12         | 1                      |

- Calls in B and C: `pr_review.bundle` 29, `orca.help` 23, `test_logs.failures` 4. All 3 calls in A were `orca.help`.
- The job text in B and C gave the whole call with its arguments filled in, such as `text((await tools.mcp__mterm__mterm_pack_pr_review__bundle({repo:"OWNER/NAME",pr:N})).content[0].text)`, and said to start with it "as it stands, no lookup needed".
- B and C also said: "When a command is still running, wait in long steps: set yield_time_ms to 30000 or more on exec_command, write_stdin and wait. Never check every second." Waits on a running command were 92 of 813 tool calls in A (13 of 2 seconds or less), 23 of 705 in B (9) and 17 of 344 in C (1). The input of the model calls that followed a wait was 11.9%, 4.4% and 8.8% of all input. C is small and had one long test run.
- No token saving is claimed for the packs from these runs: nothing here ran the same jobs without them.

## One source for the CLI and the gateway

`packs/src` is the only pack source. `manager/lib/packs` is a generated copy, because the gateway is deployed as the `manager` folder alone: after a change, run `node packs/sync-gateway.mjs`; a test fails when the two differ.

The packs in both places now read only files that git lists (not ignored files, nothing under `.git`), refuse files over 32 MB, leave out linked issues and pull requests of other repositories, and ignore submodules in `code_impact`. The code pack also locks git down itself (`packs/src/shared/git-lock.mjs`), under either host: a checkout's filters, hook settings, fsmonitor and committed bare folders start nothing, configured hooks and network includes are refused, the index is not written, and `dir` must not be a network path. The limits on which folders and repositories may be asked about are still applied by the gateway alone.
