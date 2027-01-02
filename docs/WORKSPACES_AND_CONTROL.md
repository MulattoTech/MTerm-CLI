# Workspaces, memory, handoffs and computer control

Both features are off until you turn them on.

## What you get

| Tool | Use |
| --- | --- |
| `mterm_workspace` | List workspaces, open a project folder as one, or get a short briefing |
| `mterm_remember` | Save a decision, finding, todo, done item or note |
| `mterm_recall` | Search what was saved |
| `mterm_handoff` | Record what is done and next, so another chat or app can continue |
| `mterm_computer_look` | List the windows you allowed, or see one |
| `mterm_computer_act` | Mouse and keyboard to one of those windows, then see it again |

Memory is plain files in the folder you name. There is no database or server. Give Codex and the
gateway the same folder and they share it. Text that looks like a password or key is refused.

## Codex and Codex CLI

Add to `~/.codex/config.toml`, with your own paths:

```toml
[mcp_servers.mterm_workbench]
command = "node"
args = [
  "C:/path/to/MTerm-CLI/bin/mterm-cli.js", "mcp", "--stdio",
  "--root", "C:/path/to/projects", "--allow-write",
  "--memory-dir", "C:/path/to/mterm-memory",
  "--allow-computer", "--computer-window", "Part of the game window title",
]
```

Leave out the last line to have memory without computer control. Build first with `npm run build`.

## ChatGPT and Claude.ai, through the gateway

Add to the gateway's configuration file and restart the gateway:

```json
"workspace": { "enabled": true, "dir": "C:/path/to/mterm-memory", "roots": ["C:/path/to/projects"] },
"computer": { "enabled": true, "windows": ["Part of the game window title"] }
```

In read-only mode only `mterm_recall` is available. With `computer` on, anyone who can use your
connector can see and control the named windows.

## Controlling a game

The model looks at a picture of the window and sends mouse and keys. Any Windows program in a
window works; it needs no support from the game. Use windowed or borderless mode.

- A model takes seconds per step. Turn-based, strategy, puzzle, building and menu games suit it.
  Fast action games do not; `wait_change` and batched actions help only a little.
- Keys are sent as scan codes and `look` moves the mouse relatively, which most games read.
  Games that accept only a gamepad are not supported.
- Do not use it in online or competitive games. Their rules forbid automation and accounts get
  banned. Nothing here hides from anti-cheat, and it should not.
- To stop it, push the mouse into the top-left corner of the screen. It also stops when another
  window comes to the front, and releases every key it held.
- Use a window title that only the game has. `*` allows every window except sign-in prompts and
  password managers, which gives the model as much reach as you have.
