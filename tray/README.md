# Tray monitor

A small Windows notification-area icon for MTerm-CLI. It shows whether the local manager is listening on port 19740, opens the manager page, and can add itself to your Startup folder. It starts no service and stops nothing.

Build it (the C# compiler is part of Windows):

```powershell
.\tray\build.ps1 -Out "$env:LOCALAPPDATA\MTechLabs\MTermTrayMonitor"
```

Close a running monitor before building over it.

| Start with    | Effect                                                   |
| ------------- | -------------------------------------------------------- |
| no argument   | Starts it; does nothing if one is already running.       |
| `--toggle`    | Starts it, or closes the one that is running.            |
| `--show`      | Starts it; used by the sign-in shortcut.                 |
| `--self-test` | Checks itself with a temporary shortcut; exit code 0 ok. |
