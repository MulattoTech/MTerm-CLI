# MTerm-CLI RDC GUI Load Balancer

Windows WPF account manager for Remote Desktop Commander (RDC). This is a **manager and forward-looking scheduler project**, not yet a production automatic load balancer.

## What it does

- Runs an isolated **@wonderwhy-er/desktop-commander 0.3.9** runtime, pinned by `runtime-manifest/package-lock.json` and installed under `vendor/dc-0.3.9`.
- Adds, pairs, starts, stops and unpairs separate profiles, each with its own home directory.
- Shows a timestamped **Usage & Health** view from snapshots you record yourself. It does not poll the provider, pool quotas or route calls.

## Open the GUI

Double-click the existing desktop shortcut **Desktop Commander Account Manager**, which runs `DC-Manager-GUI.ps1`. The GUI title is **MTerm-CLI RDC GUI Load Balancer**.

The source is this folder, `account-manager/`, in MTerm-CLI; it was first written as the separate `MTerm-CLI-RDC-GUI-Load-Balancer` project.

The GUI and runner use that path and the existing host's Node.js installation. Paths are intentionally pinned for this specific machine; do not assume cross-device portability.

## Console-free GUI and usage meters

Double-click `Launch-Manager.vbs` (Windows Script Host) to open the visible WPF dashboard without a persistent PowerShell or Command Prompt window for the GUI. This is user-invoked; it does not install a service, background startup task, or launch a remote worker. The existing CMD launcher is retained as a fallback. Interactive pairing still uses its normal authorization flow.

The monthly usage cards display the most recent locally recorded provider percentage per account, with a softly glowing bar, an observation time, and a conspicuous stale/unknown state. The 10,000-call figure is a user-supplied assumed monthly quota, not an independently verified provider limit; counts are estimates derived from the reported percentage. The dashboard rereads the local snapshot every 15 seconds (not the provider); a snapshot older than 30 minutes is labeled stale. Missing or invalid data is unavailable, never inferred to mean zero. Record verified usage using the existing dialog. Provider polling, quota pooling and automatic account selection based on meters are not implemented.

Run `pwsh -NoProfile -STA -File .\Test-UsageMeter.ps1` for isolated synthetic display-model, syntax and WPF-template checks. No account credentials or runtime snapshots are read by that test.

## Recover / reinstall the isolated runtime

1. Ensure Node.js 22.12+ and PowerShell 7 are installed.
2. Run `Install-Dependencies.ps1 -VerifyOnly` to validate an existing isolated runtime. To reconstruct from the committed lockfile, run `Install-Dependencies.ps1`.
3. Run `Test-Manager.ps1` (non-destructive syntax, WPF and dependency checks).
4. Open the desktop shortcut. Existing `accounts.json` and profile credentials are intentionally not included in Git; interactive authorization is required on a fresh install.

**Never** run npm install/upgrade directly within `H:\MTechLabs\MCP` as part of this GUI's deployment. That shared runtime is used by unrelated live integrations.

## Usage

- **Add account:** creates an isolated record and home directory. Does not sign in automatically.
- **Pair in private Edge:** launches the official RDC device authorization flow using an isolated Edge browser user-data directory, avoiding a pre-authenticated regular browser. Check the actual provider account before approving.
- **Start selected:** launches a managed process from the pinned isolated 0.3.9 runtime after verifying stored credentials and process guards.
- **Stop selected:** stops the verified managed process; avoid during active commands.
- **Unpair / reset:** invokes the official local `remote --logout` in that profile only. To revoke server-side access, use the provider's device dashboard.
- **Suggest account:** local selection suggestion only; it does not redirect ChatGPT's installed plugin call.

The displayed email is a **user-provided label**, not an authenticated provider assertion. Two different email strings can map to the same mailbox. The actual account identity and quota are established only by the provider.

## Security

The following stay on your own computer and are ignored by Git. Never commit them:

- `accounts.json`: account labels and local preferences
- `profiles/`: remote tokens, `device.json`, browser data
- `runtime/`: PID markers, process state, logs
- `vendor/`: generated dependency tree
- Backups, credential files, diagnostic logs, temporary evidence
