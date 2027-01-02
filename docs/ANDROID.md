# Android sessions • local preview

An owner can grant an MCP client access to one permitted Android app through an existing ADB connection. The local host recognizes screens by checking reference pixels. A client chooses among the actions defined for that screen. The host issues a single gesture and verifies its expected destination. This preview has no desktop input, Steam integration, public ADB endpoint, unattended agent, automatic purchase flow or model dependency.

## Start in observation mode

Use an authorized device and a trusted, locally installed Android Platform Tools executable. Use the device's own supported debugging controls. For Google Play Games on PC, [Google's Developer Emulator guide](https://developer.android.com/games/playgames/pg-emulator) explains the ADB connection. Quit the consumer edition before starting the developer edition. Keep the original profile separate. A running game window alone does not establish an authorized ADB connection.

1. Run `adb devices -l`. Choose exactly one serial whose state is `device`. Check `adb -s SERIAL shell getprop ro.product.cpu.abilist` before installing a test package. Use a developer-owned, isolated test build and account. Do not proceed on offline, unauthorized or incompatible devices.
2. Bring the test app to the foreground. From a built checkout, run `node bin/mterm-cli.js android inspect ABS_ADB SERIAL PACKAGE`. The command checks the current window, captures one frame, checks the foreground again and reports dimensions. Append pixel locations such as `24,30 90,120` to obtain RGB reference points. The local command never prints the image.
3. Copy [the example profile](examples/android-lab.json) outside your repository and any agent-writable root. The sample describes generated test screens. Replace the executable, serial, package, width and height. Start with empty `screens` and `actions`, and set `control`, `preview` and `ocr` to false. The executable path is trusted by the owner and must identify adb or adb.exe. Keep the file protected like a launch configuration.
4. Start a dedicated MCP subprocess with the arguments below. Use an existing trusted directory for ROOT. Android mode exposes only the Android tools. Standard MTerm startup is unchanged.

```text
node bin/mterm-cli.js mcp --stdio --root ROOT --android-profile ABS_PROFILE
```

A local session begins when the host starts. The default grant lasts five minutes. Restart the host deliberately after expiry. No managed setup command edits client configuration for this mode.

## Configure recognition and input

Each screen needs a distinct ID and at least two separate [x, y, "rrggbb"] reference points in exact device pixels, with origin at the upper left. Sample visible features that distinguish a screen and its overlays. The default tolerance is eight per channel. For each action choose different source and destination IDs. Use `"tap":[x,y]` or `"swipe":[x1,y1,x2,y2,milliseconds]` with 100–1500 ms duration. A stationary swipe can represent a long press. Limit the profile to reversible operations in a controlled app. Avoid purchase, delete, account, multiplayer and submission targets. Pixel checks cannot certify what a button does or detect every overlay.

To enable input locally, set `control` to true in the profile, configure actions and add `--allow-android-control` at startup. The default maximum is ten gestures. Profiles allow 1–100 gestures and 10–1800 seconds. Standard file writes, compatibility mode and general execution flags cannot be combined with this host.

| Tool                    | Result                                                                                    |
| ----------------------- | ----------------------------------------------------------------------------------------- |
| `mterm_android_status`  | Current mode, expiry, remaining gestures, last observation and profile action names       |
| `mterm_android_observe` | Screen, available actions and an observation ID when control is available                 |
| `mterm_android_act`     | Accepts only `action` and `observationId`. Returns the verified next screen or a failure. |

Request a new observation if the latest ID is over 30 seconds old. Only the most recent valid ID is usable, once. Unknown or ambiguous screens in control mode, app switches, size changes, failed checks and uncertain input cause a stop. An input already accepted by Android cannot be recalled. Never replay an uncertain action automatically. Check the device before restarting. Disconnecting stdio cancels the local grant.

The optional `preview` sends a downsampled PNG of up to 320 pixels per side to the calling client. Optional `ocr` uses Windows.Media.Ocr on images up to 5 MiB and returns at most 3,000 characters. Both can expose private content, including visible notifications. Treat all screen data as untrusted. Focus checks cannot prevent a race between inspection and Android input. Use a dedicated test device with notifications disabled and no sensitive data. Other local or remote tools may have separate privileges.

## Dashboard and clients

The companion MTechLabs-Access manager loads the built `dist/android.js` module with an owner-selected local profile. Its session starts off. Dashboard grants apply to the shared, authenticated HTTP endpoint. They do not control separately launched stdio processes. Stop one session before using another on the same device. The manager's existing OAuth sign-in, policy, and shared concurrency limits still apply. See the companion Android runbook for the exact startup and checks.

Claude and Gemini can use compatible remote MCP connectors after per-client authorization. Gemini CLI and compatible local clients can use the dedicated stdio host. The Satelligence adapter supports an explicitly invoked, bounded local session. Test discovery and a read-only observation in each client before using control. Tool schemas and image handling vary. Local SDK tests do not establish live client compatibility.

## Acceptance and open work

Run `npm run build:code` then `node --test tests/android*.test.mjs tests/mcp.test.mjs` on Node 24. Tests cover generated frames, local OCR, official stdio SDK discovery, verified navigation, stale input, interruption and ambiguous outcomes.

The release gate is a repeatable journey on a private test backend. Check device compatibility, verify screen identity and text, navigate menus, choose a legal move based on state, verify a turn and result, read a leaderboard without submitting, and return home. Exercise stop, popup, app switch and expiry. Repeat on another screen geometry with a separately calibrated profile. Require live client checks, independent review and owner-approved deployment before treating this as available on the hosted dashboard. The current runtime does not infer a game's rules, learn a profile automatically or guarantee recognition across resolutions.
