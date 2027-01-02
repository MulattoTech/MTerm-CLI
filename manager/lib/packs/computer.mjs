// SPDX-License-Identifier: MIT
// Screen and input control for windows the owner names: a model looks at a picture and sends mouse and keys.
// Windows only. One PowerShell helper stays running, so actions are not slowed by a new process each time.
// Shared by the CLI and the gateway (packs/sync-gateway.mjs copies it), so it uses Node alone.
import { spawn } from 'node:child_process';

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
export function planActions(actions) {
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
  return actions.map((a) => {
    switch (a?.type) {
      case 'move':
        return { do: 'move', ...point(a) };
      case 'click':
        return {
          do: 'click', ...point(a), button: button(a),
          count: number(a.count, 'count', 1, 3, 1), ms: spend(number(a.ms, 'ms', 10, 5000, 40)),
        };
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
        return { do: 'key', keys: names.map(keyCode), ms: spend(number(a.ms, 'ms', 10, 10000, 50)) };
      }
      case 'down':
        return { do: 'down', keys: [keyCode(a.key)] };
      case 'up':
        return { do: 'up', keys: [keyCode(a.key)] };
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
[void][Mt]::SetProcessDPIAware()
$down = @{ left = 2; right = 8; middle = 32 }
$up = @{ left = 4; right = 16; middle = 64 }

function Get-Windows {
  foreach ($w in [Mt]::List()) {
    $p = Get-Process -Id $w[2] -ErrorAction SilentlyContinue
    @{ id = $w[0]; title = $w[1]; process = $(if ($p) { $p.ProcessName } else { '' }) }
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
    [Mt]::Key(18, $false); [void][Mt]::SetForegroundWindow($h); [Mt]::Key(18, $true)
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
function Get-Shot($area, $maxWidth) {
  $bmp = New-Object System.Drawing.Bitmap($area.w, $area.h)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.CopyFromScreen($area.x, $area.y, 0, 0, $bmp.Size)
  $g.Dispose()
  $width = [Math]::Min($area.w, $maxWidth)
  $height = [int][Math]::Max(1, $area.h * $width / $area.w)
  if ($width -ne $area.w) { $small = New-Object System.Drawing.Bitmap($bmp, $width, $height); $bmp.Dispose(); $bmp = $small }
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
      }
      switch ($s.do) {
        'move' { [void][Mt]::SetCursorPos($px, $py) }
        'click' {
          [void][Mt]::SetCursorPos($px, $py)
          for ($n = 0; $n -lt $s.count; $n++) {
            $pressed = $s.button; [Mt]::Mouse($down[$s.button], 0, 0, 0); Start-Sleep -Milliseconds $s.ms
            [Mt]::Mouse($up[$s.button], 0, 0, 0); $pressed = $null; Start-Sleep -Milliseconds 30
          }
        }
        'drag' {
          $tx = $area.x + [int]($s.toX * $scale); $ty = $area.y + [int]($s.toY * $scale)
          if ($tx -ge $area.x + $area.w -or $ty -ge $area.y + $area.h) { throw 'OUTSIDE: a point is outside the window' }
          [void][Mt]::SetCursorPos($px, $py); $pressed = $s.button; [Mt]::Mouse($down[$s.button], 0, 0, 0)
          for ($n = 1; $n -le 10; $n++) {
            Start-Sleep -Milliseconds ([int]($s.ms / 10))
            [void][Mt]::SetCursorPos($px + ($tx - $px) * $n / 10, $py + ($ty - $py) * $n / 10)
            [Mt]::Mouse(1, 0, 0, 0)
          }
          [Mt]::Mouse($up[$s.button], 0, 0, 0); $pressed = $null
        }
        'turn' {
          for ($n = 0; $n -lt 10; $n++) { [Mt]::Mouse(1, [int]($s.dx / 10), [int]($s.dy / 10), 0); Start-Sleep -Milliseconds ([int]($s.ms / 10)) }
        }
        'scroll' { [Mt]::Mouse(2048, 0, 0, 120 * $s.amount) }
        'key' {
          foreach ($k in $s.keys) { $held.Add($k); [Mt]::Key($k, $false) }
          $left = $s.ms
          while ($left -gt 0) { Start-Sleep -Milliseconds ([Math]::Min(100, $left)); $left -= 100; Assert-Safe $h }
          foreach ($k in $s.keys) { [Mt]::Key($k, $true); [void]$held.Remove($k) }
        }
        'down' { foreach ($k in $s.keys) { $held.Add($k); [Mt]::Key($k, $false) } }
        'up' { foreach ($k in $s.keys) { [Mt]::Key($k, $true); [void]$held.Remove($k) } }
        'text' { foreach ($c in $s.text.ToCharArray()) { Assert-Safe $h; [Mt]::Char($c); Start-Sleep -Milliseconds 5 } }
        'wait' { Start-Sleep -Milliseconds $s.ms }
        'change' {
          $first = Get-Patch $px $py $s.size
          $watch = [Diagnostics.Stopwatch]::StartNew()
          while ($watch.ElapsedMilliseconds -lt $s.ms -and (Get-Patch $px $py $s.size) -eq $first) { Start-Sleep -Milliseconds 20 }
        }
      }
      $done++
    }
  } finally {
    # Nothing stays pressed, whatever stopped the run.
    foreach ($k in @($held)) { [Mt]::Key($k, $true) }
    if ($pressed) { [Mt]::Mouse($up[$pressed], 0, 0, 0) }
  }
  $done
}

while ($null -ne ($line = [Console]::In.ReadLine())) {
  $q = $line | ConvertFrom-Json
  try {
    if ($q.op -eq 'list') { $r = @{ windows = @(Get-Windows) } }
    else {
      $h = [IntPtr][long]$q.id
      Set-Front $h
      $area = Get-Area $h
      $scale = [double]$area.w / [Math]::Min($area.w, $q.maxWidth)
      $r = @{}
      if ($q.op -eq 'act') { $r.performed = Invoke-Steps $h $area $scale $q.steps; Start-Sleep -Milliseconds 120 }
      if ($q.look) { $r += Get-Shot (Get-Area $h) $q.maxWidth }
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
      pending?.resolve(JSON.parse(line));
    }
  });
  child.stderr.on('data', (chunk) => (errors = (errors + chunk).slice(-2000)));
  child.on('error', (error) => end(error));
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
        child.stdin.write(JSON.stringify(request) + '\n');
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

  const ask = (request) => {
    const next = queue.then(async () => {
      if (platform !== 'win32') refuse('UNSUPPORTED_PLATFORM', 'Screen control needs Windows.');
      if (!running || running.child?.exitCode !== null) running = host();
      const answer = await running.ask(request);
      if (answer.ok) return answer.result;
      const [, code, message] = /^(FOCUS|STOPPED|OUTSIDE): (.*)$/.exec(answer.error) ?? [];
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
  const picture = ({ image, ...rest }) => ({ ...rest, ...(image ? { image, mimeType: 'image/jpeg' } : {}) });

  return {
    /** No window: the windows that may be controlled. A window: a picture of it. */
    async look({ window, maxWidth } = {}) {
      if (window === undefined) return list();
      const w = await target(window);
      return picture({ window: w.title, ...(await ask({ op: 'look', id: w.id, look: true, maxWidth: width(maxWidth) })) });
    },
    /** Positions are pixels of the picture look returned with the same maxWidth. */
    async act({ window, actions, maxWidth, look = true } = {}) {
      const steps = planActions(actions);
      const w = await target(window);
      const result = await ask({ op: 'act', id: w.id, steps, look: look !== false, maxWidth: width(maxWidth) });
      return picture({ window: w.title, ...result });
    },
    async close() {
      running?.child?.kill();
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
  'actions: {type: click|move, x, y, button?, count?}, {type: drag, x, y, toX, toY}, {type: key, key: "w" or "ctrl+s", ms: hold time}, {type: down|up, key}, {type: text, text}, {type: look, dx, dy} to turn a game camera, {type: scroll, amount}, {type: wait, ms}, {type: wait_change, x, y, ms}. Positions are pixels of the last picture.';
