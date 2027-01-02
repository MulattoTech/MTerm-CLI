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
| `mterm_tactics` | Board positions, movement, threats, attack odds and a playbook for grid games |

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

## Android games through scrcpy

Any game on an Android phone or emulator can be played through [scrcpy](https://github.com/Genymobile/scrcpy),
which shows the screen in a Windows window and turns the mouse into touch.

```powershell
scrcpy --window-title "Tacticus" --stay-awake
```

Then allow that window: `--computer-window Tacticus`, or `"windows": ["Tacticus"]` in the gateway.

| Touch | Action |
| --- | --- |
| Tap | `{ "type": "click", "x": 200, "y": 400 }` |
| Long press | the same with `"ms": 800` |
| Swipe or drag a unit | `{ "type": "drag", "x": 200, "y": 700, "toX": 200, "toY": 300, "ms": 400 }` |
| Back | `{ "type": "click", "x": 200, "y": 400, "button": "right" }` |
| Pinch | `down ctrl`, a `drag`, `up ctrl` in one call |

- Any phone resolution and either orientation works: positions are pixels of the picture, which is
  the window scaled to at most `maxWidth` (1280 unless you give one, up to 1920). Make the window
  large enough that the text is readable, and keep it fully on screen.
- After a rotation or resize, the next action is refused with `CHANGED` until the model looks again.
- [ANDROID.md](ANDROID.md) is a stricter alternative over ADB: only defined screens and actions of one app.
- Keep scrcpy's default mouse mode. `--mouse=uhid` captures the pointer and positions stop working.
- Use it for your own game or one that allows automation. Warhammer 40,000: Tacticus itself is an
  online game; check its terms, as accounts can be banned for automation.

## Grid and hex games

`mterm_tactics` gives the model the arithmetic it does badly by eye:

| `op` | Gives |
| --- | --- |
| `guide` | A turn-by-turn playbook: resume, identify the screen, calibrate, plan, act, verify, remember |
| `cells` | The screen position of every cell |
| `moves` | Where a unit can go, whom it can strike from there, and who can strike it next turn |
| `lineup` | The team that meets the most event objectives (by points), then the strongest |
| `odds` | Average, low and high damage and the chance to kill, with armour, piercing, variance and crits |

A board is `{ "layout": "rows", "cols": 9, "rows": 7, "origin": {"x":120,"y":300}, "step": {"x":70,"y":60} }`:
the centre of cell `[0,0]` and the spacing between cell centres on the picture. Use `columns` for
flat-topped hexes and `square` for square grids; `shift: -1` if the first offset row sits left or
up. Pass `board` to `look` or `act` to have `column,row` written on each cell, and to click with
`{ "type": "click", "cell": [3,4] }`.

Boards drawn in strong perspective do not fit this model. Movement costs, line of sight and special
abilities differ between games and are left to the model, which can record what it learns with
`mterm_remember`.

### Warhammer 40,000: Tacticus

Add `"game": "tacticus"`. `guide` then includes the default damage, damage-type and terrain rules,
and `odds` takes `type` (for example `power` or `bolter`) and `highGround`, `trench`, `razorWire`,
`tallGrass`, `targetVehicle`, `gravis` and `heavyWeapon`.

The guide also sets priorities: redeem codes, events with a team chosen for their optional
objectives, arena, then campaigns, and it keeps your roster in memory. These are instructions for the
model; none of it runs on a schedule by itself, and it has not been tried in the game.

The rules are a dated summary of the community wiki. Character, ability, item, upgrade and event
data is not included: it changes with each update, so the model reads it from the screen or looks it
up when needed and saves it with `mterm_remember`. Blocks, traits beyond those named, and character
abilities are not calculated. This project is not affiliated with Snowprint Studios or Games
Workshop.

## What the window check cannot do

A window is chosen by its title, so another program with the same title would match. Input and
pictures are refused when another program's window lies over the target, but a click-through overlay
is not detected and would appear in a picture. The checks run just before each step, so something
appearing in that instant could still be hit. A helper that is force-killed cannot release keys;
press and release any stuck key.

Memory checks links when it opens a file. Another program running as you could swap a file for a
link in between; it could also read and write those files itself. Git details are shown only when
the checkout's Git folder lies inside an allowed root.
