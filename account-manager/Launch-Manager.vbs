' User-invoked launcher for the visible WPF manager only; does not launch remote workers.
Option Explicit
Dim fso, shell, root, gui, pwsh, q, cmd
Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")
root = fso.GetParentFolderName(WScript.ScriptFullName)
gui = fso.BuildPath(root, "DC-Manager-GUI.ps1")
pwsh = shell.ExpandEnvironmentStrings("%ProgramFiles%") & "\PowerShell\7\pwsh.exe"
If Not fso.FileExists(gui) Or Not fso.FileExists(pwsh) Then
  MsgBox "PowerShell 7 or the manager GUI is missing.", vbExclamation, "RDC GUI Load Balancer"
  WScript.Quit 1
End If
q = Chr(34)
cmd = q & pwsh & q & " -NoProfile -STA -WindowStyle Hidden -File " & q & gui & q
shell.Run cmd, 0, False
