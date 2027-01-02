// SPDX-License-Identifier: MIT
// Screen and input control for windows the owner names: a model looks at a picture and sends mouse and keys.
// Windows only. One PowerShell helper stays running, so actions are not slowed by a new process each time.
// Shared by the CLI and the gateway (packs/sync-gateway.mjs copies it), so it uses Node alone.
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { centre, readBoard } from './tactics.mjs';

export class ComputerRefused extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}
const refuse = (code, message) => {
  throw new ComputerRefused(code, message);
};

// Sign-in prompts and password managers are never targets, whatever the owner allowed.
const BLOCKED = /^(logonui|consent|credentialuibroker|lockapp|keepass|keepassxc|1password|bitwarden|lastpass|dashlane)$/i;
const BUTTONS = ['left', 'right', 'middle'];
const MAX_ACTIONS = 60;
const MAX_MS = 20000;

const KEYS = {
  backspace: 8, tab: 9, enter: 13, shift: 16, ctrl: 17, alt: 18, pause: 19, capslock: 20, esc: 27, space: 32,
  pageup: 33, pagedown: 34, end: 35, home: 36, left: 37, up: 38, right: 39, down: 40, insert: 45, delete: 46,
  ';': 186, '=': 187, ',': 188, '-': 189, '.': 190, '/': 191, '`': 192, '[': 219, '\\': 220, ']': 221, "'": 222,
};
for (let i = 0; i < 26; i++) KEYS[String.fromCharCode(97 + i)] = 65 + i;
for (let i = 0; i < 10; i++) {
  KEYS[String(i)] = 48 + i;
  KEYS['num' + i] = 96 + i;
}
for (let i = 1; i <= 12; i++) KEYS['f' + i] = 111 + i;
// The Windows key is left out on purpose: it leaves the allowed window.

const number = (value, field, min, max, fallback) => {
  if (value === undefined && fallback !== undefined) return fallback;
  if (!Number.isFinite(value) || value < min || value > max)
    refuse('INVALID_ARGUMENT', `${field} must be from ${min} to ${max}.`);
  return Math.round(value);
};
const keyCode = (name) => {
  const code = KEYS[String(name).toLowerCase()];
  if (code === undefined) refuse('INVALID_ARGUMENT', 'Unknown key: ' + String(name).slice(0, 20));
  return code;
};

/** Checks a list of actions and turns it into the small steps the helper runs. */
export function planActions(actions, board) {
  const grid = board === undefined ? undefined : readBoard(board);
  if (!Array.isArray(actions) || actions.length < 1 || actions.length > MAX_ACTIONS)
    refuse('INVALID_ARGUMENT', `Give 1 to ${MAX_ACTIONS} actions.`);
  let total = 0;
  const spend = (ms) => {
    total += ms;
    if (total > MAX_MS) refuse('INVALID_ARGUMENT', `One call may take at most ${MAX_MS / 1000} seconds.`);
    return ms;
  };
  const point = (a) => ({ x: number(a.x, 'x', 0, 20000), y: number(a.y, 'y', 0, 20000) });
  const button = (a) => {
    const name = a.button ?? 'left';
    if (!BUTTONS.includes(name)) refuse('INVALID_ARGUMENT', 'button is left, right or middle.');
    return name;
  };
  // Chords that leave the window are refused, however the keys are put together.
  const held = new Set();
  const noEscape = (codes) => {
    const all = new Set([...held, ...codes]);
    const alt = all.has(KEYS.alt) && (all.has(KEYS.tab) || all.has(KEYS.esc) || all.has(KEYS.f4) || all.has(KEYS.space));
    if (alt || (all.has(KEYS.ctrl) && all.has(KEYS.esc)))
      refuse('INVALID_ARGUMENT', 'Keys that switch away from the window are not allowed.');
    return codes;
  };
  // A board cell may stand in for a position.
  const place = (a) => {
    if (!a?.cell && !a?.toCell) return a;
    if (!grid) refuse('INVALID_ARGUMENT', 'Give the board to use cells.');
    const to = a.toCell ? centre(grid, a.toCell) : undefined;
    return { ...a, ...(a.cell ? centre(grid, a.cell) : {}), ...(to ? { toX: to.x, toY: to.y } : {}) };
  };
  return actions.map(place).map((a) => {
    switch (a?.type) {
      case 'move':
        return { do: 'move', ...point(a) };
      case 'click': {
        const count = number(a.count, 'count', 1, 3, 1);
        const ms = number(a.ms, 'ms', 10, 5000, 40);
        spend(ms * count);
        return { do: 'click', ...point(a), button: button(a), count, ms };
      }
      case 'drag':
        return {
          do: 'drag', ...point(a), toX: number(a.toX, 'toX', 0, 20000), toY: number(a.toY, 'toY', 0, 20000),
          button: button(a), ms: spend(number(a.ms, 'ms', 50, 5000, 300)),
        };
      case 'look': // Relative mouse movement, as a game camera reads it.
        return {
          do: 'turn', dx: number(a.dx, 'dx', -5000, 5000, 0), dy: number(a.dy, 'dy', -5000, 5000, 0),
          ms: spend(number(a.ms, 'ms', 10, 3000, 100)),
        };
      case 'scroll':
        return { do: 'scroll', amount: number(a.amount, 'amount', -20, 20) };
      case 'key': {
        const names = String(a.key ?? '').split('+');
        if (names.length > 4) refuse('INVALID_ARGUMENT', 'At most four keys together.');
        return { do: 'key', keys: noEscape(names.map(keyCode)), ms: spend(number(a.ms, 'ms', 10, 10000, 50)) };
      }
      case 'down': {
        const keys = noEscape([keyCode(a.key)]);
        held.add(keys[0]);
        return { do: 'down', keys };
      }
      case 'up': {
        const keys = [keyCode(a.key)];
        held.delete(keys[0]);
        return { do: 'up', keys };
      }
      case 'text': {
        if (typeof a.text !== 'string' || !a.text || a.text.length > 500)
          refuse('INVALID_ARGUMENT', 'text needs 1 to 500 characters.');
        spend(a.text.length * 8);
        return { do: 'text', text: a.text };
      }
      case 'wait':
        return { do: 'wait', ms: spend(number(a.ms, 'ms', 10, 10000)) };
      case 'wait_change': // Returns as soon as the area around a point changes.
        return { do: 'change', ...point(a), size: number(a.size, 'size', 4, 400, 40), ms: spend(number(a.ms, 'ms', 50, 10000, 3000)) };
      default:
        return refuse('INVALID_ARGUMENT', 'Unknown action type.');
    }
  });
}

const HOST = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
Add-Type -AssemblyName System.Drawing, System.Windows.Forms
Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @'
using System;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public static class Mt {
  public delegate bool Each(IntPtr h, IntPtr l);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
  [StructLayout(LayoutKind.Sequential)] public struct MOUSE { public int dx, dy; public uint data, flags, time; public IntPtr extra; }
  [StructLayout(LayoutKind.Sequential)] public struct KEY { public ushort vk, scan; public uint flags, time; public IntPtr extra; }
  [StructLayout(LayoutKind.Explicit)] public struct U { [FieldOffset(0)] public MOUSE mi; [FieldOffset(0)] public KEY ki; }
  [StructLayout(LayoutKind.Sequential)] public struct INPUT { public uint type; public U u; }
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr v);
  [DllImport("user32.dll")] public static extern bool EnumWindows(Each f, IntPtr l);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int n);
  [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool ClientToScreen(IntPtr h, ref POINT p);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT p);
  [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(POINT p);
  [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr h, uint flags);
  [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr h, uint cmd);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr h, int index);
  [DllImport("user32.dll")] public static extern short GetAsyncKeyState(int vk);
  [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr h, int attribute, out int value, int size);
  // Whether any other window lies over any part of the area. Hidden, cloaked and click-through ones do not count.
  public static bool Covered(IntPtr h, int x, int y, int w, int height) {
    uint own; GetWindowThreadProcessId(h, out own);
    for (IntPtr a = GetWindow(h, 3); a != IntPtr.Zero; a = GetWindow(a, 3)) {
      if (!IsWindowVisible(a) || IsIconic(a)) continue;
      int cloaked; if (DwmGetWindowAttribute(a, 14, out cloaked, 4) == 0 && cloaked != 0) continue;
      if ((GetWindowLong(a, -20) & 0x20) != 0) continue;
      uint pid; GetWindowThreadProcessId(a, out pid);
      // The target's own menus and dialogs are part of it; its program's other windows are not.
      if (pid == own && GetWindow(a, 4) == h) continue;
      RECT r; if (!GetWindowRect(a, out r)) continue;
      if (r.R - r.L < 2 || r.B - r.T < 2) continue;
      if (r.L < x + w && r.R > x && r.T < y + height && r.B > y) return true;
    }
    return false;
  }
  public static bool OnTop(IntPtr h, int x, int y) {
    var p = new POINT { X = x, Y = y };
    return GetAncestor(WindowFromPoint(p), 2) == h;
  }
  [DllImport("user32.dll")] public static extern uint MapVirtualKey(uint code, uint type);
  [DllImport("user32.dll", SetLastError = true)] public static extern uint SendInput(uint n, INPUT[] i, int size);
  public static List<object[]> List() {
    var found = new List<object[]>();
    EnumWindows((h, l) => {
      if (!IsWindowVisible(h)) return true;
      var s = new StringBuilder(300);
      GetWindowText(h, s, 300);
      if (s.Length == 0) return true;
      uint pid; GetWindowThreadProcessId(h, out pid);
      found.Add(new object[] { h.ToInt64(), s.ToString(), pid });
      return true;
    }, IntPtr.Zero);
    return found;
  }
  static void Send(INPUT i) {
    if (SendInput(1, new[] { i }, Marshal.SizeOf(typeof(INPUT))) != 1) throw new Exception("input refused by Windows");
  }
  public static void Mouse(uint flags, int dx, int dy, int data) {
    var i = new INPUT { type = 0 };
    i.u.mi = new MOUSE { dx = dx, dy = dy, data = unchecked((uint)data), flags = flags };
    Send(i);
  }
  // Scan codes, which games that ignore virtual keys still read.
  public static void Key(ushort vk, bool up) {
    var i = new INPUT { type = 1 };
    bool extended = (vk >= 33 && vk <= 46);
    uint flags = 8u | (up ? 2u : 0u) | (extended ? 1u : 0u);
    i.u.ki = new KEY { scan = (ushort)MapVirtualKey(vk, 0), flags = flags };
    Send(i);
  }
  public static void Char(char c) {
    var i = new INPUT { type = 1 };
    i.u.ki = new KEY { scan = c, flags = 4 }; Send(i);
    i.u.ki = new KEY { scan = c, flags = 6 }; Send(i);
  }
}
'@
# Real pixels on every monitor, whatever its scaling; older Windows has only the simpler call.
try { if (-not [Mt]::SetProcessDpiAwarenessContext([IntPtr](-4))) { throw 'no' } } catch { [void][Mt]::SetProcessDPIAware() }
$down = @{ left = 2; right = 8; middle = 32 }
$up = @{ left = 4; right = 16; middle = 64 }

function Get-Windows {
  foreach ($w in [Mt]::List()) {
    $p = Get-Process -Id $w[2] -ErrorAction SilentlyContinue
    @{ pid = $w[2]; id = $w[0]; title = $w[1]; process = $(if ($p) { $p.ProcessName } else { '' }) }
  }
}
function Get-Area($h) {
  $r = New-Object Mt+RECT; [void][Mt]::GetClientRect($h, [ref]$r)
  $o = New-Object Mt+POINT; [void][Mt]::ClientToScreen($h, [ref]$o)
  if ($r.R -le 0 -or $r.B -le 0) { throw 'the window has no visible area' }
  @{ x = $o.X; y = $o.Y; w = $r.R; h = $r.B }
}
function Set-Front($h) {
  if ([Mt]::IsIconic($h)) { [void][Mt]::ShowWindow($h, 9) }
  if ([Mt]::GetForegroundWindow() -ne $h) {
    # An empty mouse movement lets this process set the front window without pressing any key.
    [Mt]::Mouse(1, 0, 0, 0); [void][Mt]::SetForegroundWindow($h)
    Start-Sleep -Milliseconds 150
  }
  if ([Mt]::GetForegroundWindow() -ne $h) { throw 'FOCUS: the window could not be brought to the front' }
}
function Assert-Safe($h) {
  $c = New-Object Mt+POINT; [void][Mt]::GetCursorPos([ref]$c)
  $v = [System.Windows.Forms.SystemInformation]::VirtualScreen
  if ($c.X -le $v.Left + 2 -and $c.Y -le $v.Top + 2) { throw 'STOPPED: the mouse is in the top-left corner' }
  if ([Mt]::GetForegroundWindow() -ne $h) { throw 'FOCUS: another window came to the front' }
}
function Get-Size($area, $maxWidth) {
  $width = [Math]::Min($area.w, $maxWidth)
  @{ width = $width; height = [int][Math]::Max(1, $area.h * $width / $area.w) }
}
function Assert-Uncovered($h, $x, $y) {
  if (-not [Mt]::OnTop($h, $x, $y)) { throw 'COVERED: another window is over that part' }
}
function Assert-Visible($h, $area) {
  if ([Mt]::Covered($h, $area.x, $area.y, $area.w, $area.h)) { throw 'COVERED: another window is over the target' }
}
# Keys the person at the keyboard is holding would combine with ours into shortcuts that leave the window.
function Assert-Hands($held) {
  foreach ($k in 18, 17, 91, 92) {
    if (-not $held.Contains($k) -and ([Mt]::GetAsyncKeyState($k) -band 0x8000)) { throw 'STOPPED: Alt, Ctrl or the Windows key is being held' }
  }
}
# Scroll and camera turns act where the pointer is, so it must be over the window first.
function Set-Pointer($h, $area) {
  $c = New-Object Mt+POINT; [void][Mt]::GetCursorPos([ref]$c)
  if (-not [Mt]::OnTop($h, $c.X, $c.Y)) { [void][Mt]::SetCursorPos($area.x + $area.w / 2, $area.y + $area.h / 2) }
  [void][Mt]::GetCursorPos([ref]$c)
  Assert-Uncovered $h $c.X $c.Y
}
function Get-Shot($area, $maxWidth, $labels) {
  $bmp = New-Object System.Drawing.Bitmap($area.w, $area.h)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.CopyFromScreen($area.x, $area.y, 0, 0, $bmp.Size)
  $g.Dispose()
  $size = Get-Size $area $maxWidth
  $width = $size.width; $height = $size.height
  if ($width -ne $area.w) { $small = New-Object System.Drawing.Bitmap($bmp, $width, $height); $bmp.Dispose(); $bmp = $small }
  if ($labels) {
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $font = New-Object System.Drawing.Font('Consolas', 9, [System.Drawing.FontStyle]::Bold)
    $format = New-Object System.Drawing.StringFormat
    $format.Alignment = 'Center'; $format.LineAlignment = 'Center'
    foreach ($l in $labels) {
      $box = $g.MeasureString($l.text, $font)
      $g.FillRectangle([System.Drawing.Brushes]::Black, [single]($l.x - $box.Width / 2), [single]($l.y - $box.Height / 2), $box.Width, $box.Height)
      $g.DrawString($l.text, $font, [System.Drawing.Brushes]::Yellow, [single]$l.x, [single]$l.y, $format)
    }
    $g.Dispose()
  }
  $codec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object MimeType -eq 'image/jpeg'
  $quality = 75
  do {
    $params = New-Object System.Drawing.Imaging.EncoderParameters(1)
    $params.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter([System.Drawing.Imaging.Encoder]::Quality, [long]$quality)
    $ms = New-Object System.IO.MemoryStream
    $bmp.Save($ms, $codec, $params)
    $quality -= 20
  } while ($ms.Length -gt 300000 -and $quality -gt 10)
  $bmp.Dispose()
  @{ image = [Convert]::ToBase64String($ms.ToArray()); width = $width; height = $height }
}
function Get-Patch($x, $y, $size) {
  $bmp = New-Object System.Drawing.Bitmap($size, $size)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.CopyFromScreen($x - $size / 2, $y - $size / 2, 0, 0, $bmp.Size)
  $g.Dispose()
  $ms = New-Object System.IO.MemoryStream
  $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Bmp); $bmp.Dispose()
  [Convert]::ToBase64String($ms.ToArray())
}
function Invoke-Steps($h, $area, $scale, $steps) {
  $held = New-Object System.Collections.Generic.List[int]
  $pressed = $null
  $done = 0
  try {
    foreach ($s in $steps) {
      Assert-Safe $h
      if ($null -ne $s.x) {
        $px = $area.x + [int]($s.x * $scale); $py = $area.y + [int]($s.y * $scale)
        if ($px -ge $area.x + $area.w -or $py -ge $area.y + $area.h) { throw 'OUTSIDE: a point is outside the window' }
        Assert-Uncovered $h $px $py
      }
      switch ($s.do) {
        'move' { [void][Mt]::SetCursorPos($px, $py) }
        'click' {
          [void][Mt]::SetCursorPos($px, $py)
          for ($n = 0; $n -lt $s.count; $n++) {
            Assert-Safe $h; Assert-Uncovered $h $px $py
            [void][Mt]::SetCursorPos($px, $py)
            $pressed = $s.button; [Mt]::Mouse($down[$s.button], 0, 0, 0); Start-Sleep -Milliseconds $s.ms
            [Mt]::Mouse($up[$s.button], 0, 0, 0); $pressed = $null; Start-Sleep -Milliseconds 30
          }
        }
        'drag' {
          $tx = $area.x + [int]($s.toX * $scale); $ty = $area.y + [int]($s.toY * $scale)
          if ($tx -ge $area.x + $area.w -or $ty -ge $area.y + $area.h) { throw 'OUTSIDE: a point is outside the window' }
          Assert-Uncovered $h $tx $ty
          [void][Mt]::SetCursorPos($px, $py); $pressed = $s.button; [Mt]::Mouse($down[$s.button], 0, 0, 0)
          for ($n = 1; $n -le 10; $n++) {
            Start-Sleep -Milliseconds ([int]($s.ms / 10))
            $mx = [int]($px + ($tx - $px) * $n / 10); $my = [int]($py + ($ty - $py) * $n / 10)
            Assert-Safe $h; Assert-Uncovered $h $mx $my
            [void][Mt]::SetCursorPos($mx, $my)
            [Mt]::Mouse(1, 0, 0, 0)
          }
          [Mt]::Mouse($up[$s.button], 0, 0, 0); $pressed = $null
        }
        'turn' {
          # Small movements must add up exactly, so each step sends the difference of two rounded positions.
          Set-Pointer $h $area
          $sx = 0; $sy = 0
          for ($n = 1; $n -le 10; $n++) {
            Assert-Safe $h
            $c = New-Object Mt+POINT; [void][Mt]::GetCursorPos([ref]$c); Assert-Uncovered $h $c.X $c.Y
            $nx = [int]($s.dx * $n / 10); $ny = [int]($s.dy * $n / 10)
            [Mt]::Mouse(1, $nx - $sx, $ny - $sy, 0); $sx = $nx; $sy = $ny
            Start-Sleep -Milliseconds ([int]($s.ms / 10))
          }
        }
        'scroll' { Set-Pointer $h $area; [Mt]::Mouse(2048, 0, 0, 120 * $s.amount) }
        'key' {
          Assert-Hands $held
          foreach ($k in $s.keys) { $held.Add($k); [Mt]::Key($k, $false) }
          $left = $s.ms
          while ($left -gt 0) { Start-Sleep -Milliseconds ([Math]::Min(100, $left)); $left -= 100; Assert-Safe $h }
          foreach ($k in $s.keys) { [Mt]::Key($k, $true); [void]$held.Remove($k) }
        }
        'down' { Assert-Hands $held; foreach ($k in $s.keys) { $held.Add($k); [Mt]::Key($k, $false) } }
        'up' { foreach ($k in $s.keys) { [Mt]::Key($k, $true); [void]$held.Remove($k) } }
        'text' { Assert-Hands $held; foreach ($c in $s.text.ToCharArray()) { Assert-Safe $h; [Mt]::Char($c); Start-Sleep -Milliseconds 5 } }
        'wait' { Start-Sleep -Milliseconds $s.ms }
        'change' {
          # The watched square stays inside the window.
          $side = [Math]::Min($s.size, [Math]::Min($area.w, $area.h))
          $px = [Math]::Max($area.x + [int]($side / 2), [Math]::Min($px, $area.x + $area.w - [int]($side / 2) - 1))
          $py = [Math]::Max($area.y + [int]($side / 2), [Math]::Min($py, $area.y + $area.h - [int]($side / 2) - 1))
          Assert-Visible $h $area
          $first = Get-Patch $px $py $side
          $watch = [Diagnostics.Stopwatch]::StartNew()
          while ($watch.ElapsedMilliseconds -lt $s.ms) {
            Start-Sleep -Milliseconds 20
            Assert-Visible $h $area
            if ((Get-Patch $px $py $side) -ne $first) { break }
          }
        }
      }
      $done++
    }
  } finally {
    # Nothing stays pressed, whatever stopped the run.
    foreach ($k in @($held)) { try { [Mt]::Key($k, $true) } catch {} }
    if ($pressed) { try { [Mt]::Mouse($up[$pressed], 0, 0, 0) } catch {} }
  }
  $done
}

while ($null -ne ($line = [Console]::In.ReadLine())) {
  $q = $line | ConvertFrom-Json
  try {
    if ($q.op -eq 'list') { $r = @{ windows = @(Get-Windows) } }
    else {
      $h = [IntPtr][long]$q.id
      # A handle can be reused by Windows, so it must still belong to the same program.
      $owner = [uint32]0; [void][Mt]::GetWindowThreadProcessId($h, [ref]$owner)
      $name = New-Object System.Text.StringBuilder 300; [void][Mt]::GetWindowText($h, $name, 300)
      $matches = @($q.titles | Where-Object { $_ -eq '*' -or $name.ToString().IndexOf($_, [StringComparison]::OrdinalIgnoreCase) -ge 0 })
      if ($owner -ne $q.pid -or -not $matches.Count) { throw 'CHANGED: that window is no longer the one you allowed; look again' }
      Set-Front $h
      $area = Get-Area $h
      $scale = [double]$area.w / [Math]::Min($area.w, $q.maxWidth)
      $r = @{}
      # Positions from an old picture are wrong once the window is resized or turned.
      if ($q.seen -and ($area.w -ne $q.seen.w -or $area.h -ne $q.seen.h -or $q.maxWidth -ne $q.seen.maxWidth)) {
        throw 'CHANGED: the window changed size since the last picture; look again'
      }
      if ($q.op -eq 'act') { $r.performed = Invoke-Steps $h $area $scale $q.steps; Start-Sleep -Milliseconds 120 }
      if ($q.look) { $after = Get-Area $h; Assert-Visible $h $after; $r += Get-Shot $after $q.maxWidth $q.labels; $r.client = @{ w = $after.w; h = $after.h } }
    }
    $out = @{ ok = $true; result = $r }
  } catch { $out = @{ ok = $false; error = $_.Exception.Message } }
  [Console]::Out.WriteLine(($out | ConvertTo-Json -Compress -Depth 6))
}
`;

/** The running helper: one request at a time, killed if it stops answering. */
function startHost() {
  const child = spawn(
    (process.env.SystemRoot ?? 'C:\\Windows') + '\\System32\\WindowsPowerShell\\v1.0\\powershell.exe',
    ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand',
      // The script is read from the first lines of standard input, as it is too long for a command line.
      Buffer.from(
        "$s = [Console]::In.ReadLine(); Invoke-Expression ([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($s)))",
        'utf16le',
      ).toString('base64')],
    { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] },
  );
  let buffer = '';
  let errors = '';
  let waiting;
  const end = (error) => {
    const pending = waiting;
    waiting = undefined;
    pending?.reject(error);
  };
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    buffer += chunk;
    let at;
    while ((at = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, at).trim();
      buffer = buffer.slice(at + 1);
      if (!line.startsWith('{')) continue;
      const pending = waiting;
      waiting = undefined;
      try {
        pending?.resolve(JSON.parse(line));
      } catch {
        pending?.reject(new Error('The screen helper answered with something unreadable.'));
        child.kill();
      }
    }
  });
  child.stderr.on('data', (chunk) => (errors = (errors + chunk).slice(-2000)));
  child.on('error', (error) => end(error));
  child.stdin.on('error', (error) => end(error));
  // An idle helper never holds the program open; the timer below does while a request waits.
  for (const part of [child, child.stdin, child.stdout, child.stderr]) part.unref?.();
  child.on('exit', () => end(new Error('The screen helper stopped. ' + errors.slice(0, 300))));
  child.stdin.write(Buffer.from(HOST, 'utf8').toString('base64') + '\n');
  return {
    child,
    ask(request, timeoutMs = MAX_MS + 30000) {
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          child.kill();
          reject(new Error('The screen helper did not answer in time.'));
        }, timeoutMs);
        waiting = {
          resolve: (value) => (clearTimeout(timer), resolve(value)),
          reject: (error) => (clearTimeout(timer), reject(error)),
        };
        // Sent as plain ASCII, so the console's code page cannot change any character.
        const wire = JSON.stringify(request).replace(/[\u0080-\uffff]/g, (c) =>
          '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'),
        );
        child.stdin.write(wire + '\n');
      });
    },
  };
}

/**
 * windows: parts of window titles the owner allows, or '*' for any. host: replaceable for tests.
 */
export function createComputer({ windows, host = startHost, platform = process.platform }) {
  if (!Array.isArray(windows) || !windows.length || windows.some((w) => typeof w !== 'string' || !w.trim()))
    refuse('INVALID_ARGUMENT', 'Name at least one window title, or * for any window.');
  const allowed = (w) =>
    !BLOCKED.test(w.process) && windows.some((p) => p === '*' || w.title.toLowerCase().includes(p.toLowerCase()));
  let running;
  let queue = Promise.resolve();
  const pictured = new Map(); // The last picture of each window.
  const named = new Map(); // Recent pictures by name, each tied to its window.

  let closing = false;
  const ask = (request) => {
    const next = queue.then(async () => {
      if (closing) refuse('STOPPED', 'Screen control is shutting down.');
      if (platform !== 'win32') refuse('UNSUPPORTED_PLATFORM', 'Screen control needs Windows.');
      if (!running || running.child?.exitCode !== null || running.child?.signalCode || running.child?.killed) running = host();
      const answer = await running.ask(request);
      if (answer.ok) return answer.result;
      const [, code, message] = /^(FOCUS|STOPPED|OUTSIDE|COVERED|CHANGED): (.*)$/.exec(answer.error) ?? [];
      return refuse(code ?? 'COMPUTER_ERROR', (message ?? answer.error).slice(0, 300));
    });
    queue = next.catch(() => {});
    return next;
  };
  const list = async () => ({ windows: (await ask({ op: 'list' })).windows.filter(allowed) });
  async function target(title) {
    if (typeof title !== 'string' || !title.trim()) refuse('INVALID_ARGUMENT', 'Name the window.');
    const found = (await list()).windows.filter((w) => w.title.toLowerCase().includes(title.toLowerCase()));
    const exact = found.filter((w) => w.title.toLowerCase() === title.toLowerCase());
    const chosen = exact.length === 1 ? exact : found;
    if (!chosen.length) refuse('NO_WINDOW', 'No allowed window has that title.');
    if (chosen.length > 1)
      refuse('AMBIGUOUS_WINDOW', 'Several windows match: ' + chosen.map((w) => w.title).join(' | ').slice(0, 300));
    return chosen[0];
  }
  const width = (value) => number(value, 'maxWidth', 320, 1920, 1280);
  // "column,row" written on each cell, so the model can check its measurements and name cells.
  const labels = (board) => {
    if (board === undefined) return undefined;
    const grid = readBoard(board);
    const found = [];
    for (let r = 0; r < grid.rows; r++)
      for (let c = 0; c < grid.cols; c++) found.push({ ...centre(grid, [c, r]), text: c + ',' + r });
    return found.slice(0, 400);
  };
  const picture = (id, maxWidth, { image, client, ...rest }) => {
    if (!image) return rest;
    // Named on each picture, so one chat's positions are never checked against another chat's picture.
    const name = randomUUID().slice(0, 12);
    const taken = { ...client, maxWidth };
    pictured.set(id, taken);
    named.set(name, { id, taken });
    if (named.size > 200) named.delete(named.keys().next().value);
    return { ...rest, picture: name, image, mimeType: 'image/jpeg' };
  };
  return {
    /** No window: the windows that may be controlled. A window: a picture of it. */
    async look({ window, maxWidth, board } = {}) {
      if (window === undefined) return list();
      const w = await target(window);
      const size = width(maxWidth);
      const seen = await ask({
        op: 'look', id: w.id, pid: w.pid, titles: windows, look: true, maxWidth: size, labels: labels(board),
      });
      return picture(w.id, size, { window: w.title, ...seen });
    },
    /** Positions are pixels of the picture look returned with the same maxWidth. */
    async act({ window, actions, maxWidth, look = true, board, picture: from } = {}) {
      const steps = planActions(actions, board);
      const drawn = labels(board);
      const w = await target(window);
      const size = width(maxWidth);
      const given = from === undefined ? undefined : named.get(String(from));
      if (from !== undefined && given?.id !== w.id)
        refuse('CHANGED', 'That picture is not a recent one of this window; look again.');
      const result = await ask({
        op: 'act', id: w.id, pid: w.pid, titles: windows, steps, look: look !== false, maxWidth: size,
        seen: given?.taken ?? pictured.get(w.id), labels: drawn,
      });
      return picture(w.id, size, { window: w.title, ...result });
    },
    /** Lets a run finish, so its keys are released, before the helper is ended. */
    async close() {
      closing = true;
      const late = new Promise((resolve) => setTimeout(resolve, MAX_MS + 5000).unref?.());
      await Promise.race([queue, late]);
      running?.child?.stdin?.end?.();
      running?.child?.kill?.();
      running = undefined;
    },
  };
}

/** A result as MCP content: the picture as an image, the rest as text. */
export function computerContent({ image, mimeType, ...rest }) {
  return {
    content: [
      { type: 'text', text: JSON.stringify(rest) },
      ...(image ? [{ type: 'image', data: image, mimeType }] : []),
    ],
  };
}

export const ACTION_HELP =
  'actions: {type: click|move, x, y, button?, count?}, {type: drag, x, y, toX, toY}, {type: key, key: "w" or "ctrl+s", ms: hold time}, {type: down|up, key}, {type: text, text}, {type: look, dx, dy} to turn a game camera, {type: scroll, amount}, {type: wait, ms}, {type: wait_change, x, y, ms}. Positions are pixels of the last picture (pass its name as picture); with a board, cell: [col,row] (and toCell) work instead.';
