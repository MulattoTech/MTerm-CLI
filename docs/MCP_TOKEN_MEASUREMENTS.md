# MCP token measurements, 2027-01-01

Summaries of one day of measurements behind the gateway's short tool texts and the tool packs. Numbers are as
recorded on one Windows PC. Samples are small (one or two chats per setup), so treat a difference under about
20% as noise. No chat text is published. Scripts: [bench/mcp-tokens](../bench/mcp-tokens/README.md).

## Short tool texts (`shortToolTexts`)

Same eight-step job and answer key, Desktop Commander tools through the gateway, long against short
descriptions. Input tokens are the total over the chat, cached included. Every listed chat scored 9 of 9.

Two chats per setup:

| Model | Input, long | Input, short | Change | Seconds, long / short |
| --- | --- | --- | --- | --- |
| claude-haiku-5-5 | 247,052 | 141,647 | -43% | 34 / 31 |
| gpt-6-luna (Codex) | 423,596 | 357,849 | -16% | 64 / 60 |

One chat per setup:

| Model | Input, long | Input, short | Change |
| --- | --- | --- | --- |
| claude-sonnet-5-6 | 162,198 | 93,245 | -43% |
| claude-opus-5-6 | 138,564 | 92,206 | -33% |
| gpt-6.1-sol | 302,509 | 221,942 | -27% |
| gpt-6.1-terra | 368,936 | 293,043 | -21% |
| gpt-6-sol | 381,243 | 322,027 | -16% |
| gpt-6.2-sol | 296,616 | 265,214 | -11% |
| gpt-6-astra | 266,010 | 255,649 | -4% |
| gpt-6.2-astra | 252,204 | 245,438 | -3% |
| gpt-5.6-luna | 298,843 | 312,342 | +5% |
| gpt-6.3-astra | 144,927 | 173,647 | +20% |

- The clear gain is in apps that send every description up front (Claude Code: first request about 25,000
  tokens long, 16,000 short). In Codex the first request did not change, and results vary with the request count.
- Antigravity scored 9 of 9 both ways and reports no token counts. Copilot reports none either; one of its
  long-text chats failed to run. Chats on claude-fable-5-2 and one Copilot model did not start.

## One line asking for longer waits

Codex with gpt-6-luna, three slow checks, two chats per setup, all 8 of 8: without the line 281,054 input tokens,
12 requests, 198 s; with it 234,726 (-16%), 10 requests, 197 s. The line:

> When a command is still running, wait in long steps: set yield_time_ms to 30000 or more on exec_command,
> write_stdin and wait. Never check every second.

## Where tokens went in past agent chats

Replayed past tool output through near-lossless trims (Claude Code, Codex and DeepSeek Harness chats):

- The trims together saved about 1% to 5% of tool-output tokens. The exception is CI logs, where dropping the
  timestamp prefix saved 40% to 58% of that category.
- Output already present earlier in the chat was another 2% to 17%, highest in long chats.
- Polling a running command took 12.4% of all input in Codex worker chats and 7.1% in long ones. With 30 s
  waits the model gives 1.8% and 0.5%.

Tool packs are measured separately in [ORCA_TOOL_PACKS.md](ORCA_TOOL_PACKS.md) and [TOOL_ROUTER.md](TOOL_ROUTER.md).
