// SPDX-License-Identifier: MIT
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/server';
import { cancelled, fail, safeError } from '../errors.js';

const execFileAsync = promisify(execFile);

export const desktopToolSchemas = {
  screenshot: z.strictObject({
    outPath: z.string().min(1).max(4096).optional(),
  }),
  click: z.strictObject({
    x: z.number().int().min(0).max(10000),
    y: z.number().int().min(0).max(10000),
    button: z.enum(['left', 'right']).default('left'),
  }),
  typeText: z.strictObject({
    text: z.string().min(1).max(4096),
  }),
  hotkey: z.strictObject({
    keys: z.array(z.string().min(1).max(32)).min(1).max(6),
  }),
  windowAction: z.strictObject({
    action: z.enum(['list', 'focus', 'minimize', 'maximize', 'close']),
    titleContains: z.string().max(200).optional(),
  }),
  clipboardRead: z.strictObject({}),
  clipboardWrite: z.strictObject({
    text: z.string().max(65536),
  }),
};

// Single-quoted PowerShell literal: $() and backticks stay text, unlike in a double-quoted string.
export function powerShellLiteral(value: string): string {
  return "'" + value.replace(/['\u2018\u2019\u201a\u201b]/g, '$&$&') + "'";
}

async function runPowerShell(script: string, signal?: AbortSignal): Promise<string> {
  cancelled(signal);
  if (process.platform !== 'win32') fail('UNSUPPORTED_PLATFORM', 'Desktop control requires Windows.');
  const encoded = Buffer.from(`$ErrorActionPreference='Stop'; ${script}`, 'utf16le').toString('base64');
  const { stdout } = await execFileAsync(
    'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe',
    ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
    { windowsHide: true, timeout: 15000, maxBuffer: 262144, signal },
  );
  return stdout.trim();
}

export async function desktopScreenshot(input: unknown, signal?: AbortSignal) {
  const parsed = desktopToolSchemas.screenshot.parse(input);
  const tmpFile =
    parsed.outPath ??
    `C:\\Windows\\Temp\\mterm-desktop-${Date.now()}-${Math.random().toString(16).slice(2, 8)}.png`;
  const ps = [
    'Add-Type -AssemblyName System.Windows.Forms,System.Drawing',
    '$bounds = [System.Windows.Forms.SystemInformation]::VirtualScreen',
    '$bmp = New-Object System.Drawing.Bitmap([int]$bounds.Width, [int]$bounds.Height)',
    '$g = [System.Drawing.Graphics]::FromImage($bmp)',
    '$g.CopyFromScreen([int]$bounds.Left, [int]$bounds.Top, 0, 0, $bmp.Size)',
    `$bmp.Save(${powerShellLiteral(tmpFile)}, [System.Drawing.Imaging.ImageFormat]::Png)`,
    '$g.Dispose(); $bmp.Dispose()',
    `Write-Output (${powerShellLiteral(tmpFile)})`,
  ].join('\n');
  const savedPath = await runPowerShell(ps, signal);
  return { saved: true, path: savedPath };
}

export async function desktopClick(input: unknown, signal?: AbortSignal) {
  const parsed = desktopToolSchemas.click.parse(input);
  const downFlag = parsed.button === 'right' ? '0x0008' : '0x0002';
  const upFlag = parsed.button === 'right' ? '0x0010' : '0x0004';
  const ps = [
    'Add-Type -TypeDefinition @"',
    'using System;',
    'using System.Runtime.InteropServices;',
    'public class NativeMouse {',
    '  [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);',
    '  [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, uint dx, uint dy, uint dwData, UIntPtr dwExtraInfo);',
    '}',
    '"@',
    `[NativeMouse]::SetCursorPos(${parsed.x}, ${parsed.y}) | Out-Null`,
    `[NativeMouse]::mouse_event(${downFlag}, 0, 0, 0, [UIntPtr]::Zero)`,
    `[NativeMouse]::mouse_event(${upFlag}, 0, 0, 0, [UIntPtr]::Zero)`,
    'Write-Output \'{"clicked":true}\'',
  ].join('\n');
  await runPowerShell(ps, signal);
  return { clicked: true, x: parsed.x, y: parsed.y, button: parsed.button };
}

export async function desktopTypeText(input: unknown, signal?: AbortSignal) {
  const parsed = desktopToolSchemas.typeText.parse(input);
  const ps = [
    'Add-Type -AssemblyName System.Windows.Forms',
    `[System.Windows.Forms.SendKeys]::SendWait(${powerShellLiteral(parsed.text)})`,
    'Write-Output \'{"typed":true}\'',
  ].join('\n');
  await runPowerShell(ps, signal);
  return { typed: true, length: parsed.text.length };
}

export async function desktopHotkey(input: unknown, signal?: AbortSignal) {
  const parsed = desktopToolSchemas.hotkey.parse(input);
  const seq = parsed.keys
    .map((k) => {
      const low = k.toLowerCase();
      if (low === 'ctrl' || low === 'control') return '^';
      if (low === 'alt') return '%';
      if (low === 'shift') return '+';
      if (low === 'enter' || low === 'return') return '{ENTER}';
      if (low === 'tab') return '{TAB}';
      if (low === 'esc' || low === 'escape') return '{ESC}';
      return k.length === 1 ? k : `{${k.toUpperCase()}}`;
    })
    .join('');
  const ps = [
    'Add-Type -AssemblyName System.Windows.Forms',
    `[System.Windows.Forms.SendKeys]::SendWait(${powerShellLiteral(seq)})`,
    'Write-Output \'{"sent":true}\'',
  ].join('\n');
  await runPowerShell(ps, signal);
  return { sent: true, keys: parsed.keys };
}

export async function desktopWindowAction(input: unknown, signal?: AbortSignal) {
  const parsed = desktopToolSchemas.windowAction.parse(input);
  const filter = parsed.titleContains ?? '';
  const ps = [
    'Add-Type -TypeDefinition @"',
    'using System;',
    'using System.Runtime.InteropServices;',
    'public class WinApi {',
    '  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);',
    '  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);',
    '}',
    '"@',
    `$procs = Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and (${powerShellLiteral(filter)} -eq '' -or $_.MainWindowTitle -like ('*' + ${powerShellLiteral(filter)} + '*')) }`,
    `if (${powerShellLiteral(parsed.action)} -eq 'list') {`,
    '  @($procs | Select-Object -First 25 Id, ProcessName, MainWindowTitle) | ConvertTo-Json -Compress',
    '} else {',
    '  $target = $procs | Select-Object -First 1',
    '  if ($null -ne $target) {',
    '    $h = [IntPtr]$target.MainWindowHandle',
    `    switch (${powerShellLiteral(parsed.action)}) {`,
    "      'focus' { [WinApi]::SetForegroundWindow($h) | Out-Null }",
    "      'minimize' { [WinApi]::ShowWindow($h, 6) | Out-Null }",
    "      'maximize' { [WinApi]::ShowWindow($h, 3) | Out-Null }",
    "      'close' { $target.CloseMainWindow() | Out-Null }",
    '    }',
    '  }',
    '  \'{"ok":true}\'',
    '}',
  ].join('\n');
  const out = await runPowerShell(ps, signal);
  return { action: parsed.action, output: out };
}

export async function desktopClipboardRead(signal?: AbortSignal) {
  const text = await runPowerShell('Get-Clipboard -Raw', signal);
  return { text };
}

export async function desktopClipboardWrite(input: unknown, signal?: AbortSignal) {
  const parsed = desktopToolSchemas.clipboardWrite.parse(input);
  await runPowerShell(`Set-Clipboard -Value ${powerShellLiteral(parsed.text)}`, signal);
  return { written: true, length: parsed.text.length };
}

function formatResult(payload: unknown, isError = false) {
  const text = JSON.stringify(payload);
  return {
    content: [{ type: 'text' as const, text }],
    structuredContent: payload as Record<string, unknown>,
    isError,
  };
}

export function registerDesktopTools(server: McpServer): void {
  const wrap =
    (handler: (args: unknown, signal: AbortSignal) => Promise<unknown>) =>
    async (args: unknown, ctx: { mcpReq?: { signal?: AbortSignal } }) => {
      try {
        return formatResult(await handler(args, ctx?.mcpReq?.signal as AbortSignal), false);
      } catch (err) {
        return formatResult({ ok: false, error: safeError(err) }, true);
      }
    };

  server.registerTool(
    'mterm_desktop_screenshot',
    {
      description: 'Capture desktop screenshot via PowerShell and System.Windows.Forms.',
      inputSchema: desktopToolSchemas.screenshot,
      annotations: { readOnlyHint: true },
    },
    wrap((a, s) => desktopScreenshot(a, s)),
  );
  server.registerTool(
    'mterm_desktop_click',
    {
      description: 'Click screen coordinates with left or right mouse button.',
      inputSchema: desktopToolSchemas.click,
      annotations: { readOnlyHint: false, destructiveHint: true },
    },
    wrap((a, s) => desktopClick(a, s)),
  );
  server.registerTool(
    'mterm_desktop_type',
    {
      description: 'Send keyboard text via PowerShell SendKeys.',
      inputSchema: desktopToolSchemas.typeText,
      annotations: { readOnlyHint: false, destructiveHint: true },
    },
    wrap((a, s) => desktopTypeText(a, s)),
  );
  server.registerTool(
    'mterm_desktop_hotkey',
    {
      description: 'Send key combinations/hotkeys via PowerShell SendKeys.',
      inputSchema: desktopToolSchemas.hotkey,
      annotations: { readOnlyHint: false, destructiveHint: true },
    },
    wrap((a, s) => desktopHotkey(a, s)),
  );
  server.registerTool(
    'mterm_desktop_window',
    {
      description: 'List or control desktop windows via PowerShell and Win32 API.',
      inputSchema: desktopToolSchemas.windowAction,
      annotations: { readOnlyHint: false, destructiveHint: true },
    },
    wrap((a, s) => desktopWindowAction(a, s)),
  );
  server.registerTool(
    'mterm_desktop_clipboard_read',
    {
      description: 'Read current text from the Windows clipboard.',
      inputSchema: desktopToolSchemas.clipboardRead,
      annotations: { readOnlyHint: true },
    },
    wrap((_, s) => desktopClipboardRead(s)),
  );
  server.registerTool(
    'mterm_desktop_clipboard_write',
    {
      description: 'Write text to the Windows clipboard.',
      inputSchema: desktopToolSchemas.clipboardWrite,
      annotations: { readOnlyHint: false, destructiveHint: true },
    },
    wrap((a, s) => desktopClipboardWrite(a, s)),
  );
}
