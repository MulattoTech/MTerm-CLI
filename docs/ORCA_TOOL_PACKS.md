# Tool packs for coding agents

Five optional packs ([ABI 1](OPTIONAL_PACKS.md)) that answer in one short call what agents otherwise piece together from `gh`, `git`, `rg`, full logs and `orca --help`. They need no model, no index and no extra dependency, and any agent that speaks MCP or has a shell can call them. They are examples to build locally: nothing here is installed in a client or switched on by default.

| Pack | Tool | Answers |
| --- | --- | --- |
| `test-logs` | `failures` | Why a PR, run or job failed: only the failing tests with their assertion and place. |
| `github` | `status` | Open PRs in one request: state, checks with job ids, merge queue, latest verdict and whether it covers the current head. |
| `pr-review` | `bundle` | What a reviewer needs: PR text, linked issue, earlier verdicts, open threads, changed files, then the diff in pages. |
| `code` | `symbol`, `search`, `impact` | Where something is defined with its body and users, grouped matches, what a change can break and which tests to run. |
| `orca` | `help` | One Orca fact with its source and the version it was checked on, or "no good match". `q="brief ROLE"` gives the facts to hand a worker before it starts. |

Every answer that is cut says what was left out and how to get it.

## Build and use

Needs Node.js 24 and, for the two GitHub packs and CI logs, a signed-in `gh`.

```text
npm ci && npm run build:code
node packs/build.mjs --out ABS_DIR [--corpus ABS_ORCA_KNOWLEDGE_DIR]
```

That writes the pinned packs, a registry, a shell launcher, and one client file per job into `ABS_DIR`. [`packs/examples`](../packs/examples) shows each client file with its paths left open.

| Job | Packs | Tools |
| --- | --- | --- |
| `build` | code, test-logs, orca | 5 |
| `review` | pr-review, code, test-logs | 5 |
| `fix-ci` | test-logs, github, code | 5 |
| `lead` | orca, github | 2 |

```text
claude --strict-mcp-config --mcp-config ABS_DIR/clients/review.mcp.json --allowedTools mcp__mterm
ABS_DIR/mterm-pack pr-review bundle repo=OWNER/REPO pr=12
```

For Codex, add `clients/review.codex.toml` to the worker's own config. For DeepSeek Harness, pass `--patch ABS_DIR/clients/review.dsh.yml`. Agents without MCP can use the launcher from any shell.

`--packs-only` starts an MCP host that lists only the allowed packs' tools and answers in plain text. It cannot be combined with the native tool options. `mterm-cli packs call` runs one tool from a shell with the same pins and approval as the host.

**Give a worker its facts before it starts.** The launcher can write them into the task file, which saves the turns a worker would spend looking them up:

```text
mterm-pack orca help "q=brief review" >> spec.md
mterm-pack pr-review bundle repo=OWNER/REPO pr=12 >> spec.md
```

## The orca pack's facts

Built in, all from Orca's MIT-licensed CLI help and bundled guides, or from the corpus's own cards: 492 commands, 26 orchestration guide sections, 9 checked facts and 12 job recipes. A test compares every recipe with the captured commands and flags.

With `--corpus`, the pack also reads a local copy of the Orca knowledge corpus through the index that the corpus builds itself (2,378 sections in the copy tested). That copy stays where it is: website captures have no licence of their own, so none are shipped. The pack refuses the corpus once its manifest differs from the one it was built against, and skips any file whose hash differs.

Each answer names its source and the Orca version it was checked on. The pack reads the installed version from the app's package file without starting Orca, and warns when the two differ. It gives one answer only when that answer accounts for the whole question and nothing else fits as well. Otherwise it says so and lists the closest commands, the likeliest with their usage, or says that it has no good match.

`node packs/orca-data.mjs` regenerates the built-in facts from a newer corpus.

## Measured, without a model

Output tokens (`o200k_base`, pack answers in MCP wire form) on real pull requests and logs of one large repository, 31 December 2026. "Careful" is what recorded agent sessions type, with their filters. **These are output sizes. They do not prove a saving in real agent runs.**

| Pack | Against the careful way | Calls | Where it loses |
| --- | --- | --- | --- |
| `test-logs` | 64 to 91% less, 11 runs | 1 instead of 2 | None found. In 46 logs, all 39 failing test names were kept. |
| `github` | 86 to 98% less than view, checks and comments | 1 instead of 3 or more | A hand-written `jq` query: 45 to 54% less for one or five PRs, 5% more for the open list. Only the head commit: 111 tokens against 26. |
| `pr-review` | 65 to 89% less for everything before the diff, 8 PRs | 1 instead of 4 | Reading every changed line as well: 7 to 66% less, and 2% more on a 6,800-line PR (12 pages against 4 commands). |
| `code` | `symbol` 11 to 83% less in 5 of 6, `search` 15 to 75%, `impact` 2 to 87% | 1 instead of 1 to 3 | One `symbol` was 14% larger. A file outline was tried and dropped: it saved nothing against a grep for definitions. |
| `orca` | 19 to 87% less than the one right `--help`, 11 cases; 94 to 99% less than the whole guide | 1 | An unsure answer lists several commands and can cost a second look. |

The first version of the `orca` pack named a wrong command in 14 of 30 new questions, so it was changed to give one answer only when sure. Each later round used questions written before the run: the last 30 gave 13 right answers, 13 with the right command in the short list, 3 without it and 1 wrong, since fixed. Over all 232 questions in `packs/bench/orca-questions.json`, now used for tuning, it gives 89 right answers, 122 right in the short list, 21 without an answer and none wrong.

Five tools add about 900 tokens to every turn; the 53 native tools add about 16,000.

Not measured: tokens, time and quality of finished jobs in Orca. Claude Code and DeepSeek Harness were started with all four job files and Codex with two, each against a local stand-in model. Other clients are not tested.

To repeat: `packs/bench/compare.mjs`, `packs/bench/orca-compare.mjs`, `packs/bench/count-tokens.py` and `packs/bench/orca-eval.mjs`. `packs/bench/runs` holds fixed jobs for runs with a model: it writes the task files, scores the answers against a key and logs tokens, time and cost.
