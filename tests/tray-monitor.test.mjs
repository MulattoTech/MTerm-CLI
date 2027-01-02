// SPDX-License-Identifier: MIT
// AI-Change: 2027-01-02-tray-monitor (Anthropic / Claude; self-reported)
// The tray monitor builds from the source here and passes its own check. Windows only: it is a Windows Forms program.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const tray = path.resolve(import.meta.dirname, '..', 'tray');

test(
  'the tray monitor builds and passes its self-test',
  { skip: process.platform !== 'win32' && 'Windows only' },
  async (t) => {
    // The long form: the monitor compares its own path with the shortcut it wrote, and CI's temp path is a short one.
    const out = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'mterm-tray-')));
    t.after(() => fs.rm(out, { recursive: true, force: true }));
    const shell = path.join(
      process.env.SystemRoot,
      'System32',
      'WindowsPowerShell',
      'v1.0',
      'powershell.exe',
    );
    const build = [
      '-NoProfile',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      path.join(tray, 'build.ps1'),
      '-Out',
      out,
    ];
    await exec(shell, build);
    const exe = path.join(out, 'MTermTrayMonitor-v2.exe');
    // The self-test uses its own event name and a temporary shortcut; it leaves a running monitor alone.
    await exec(exe, ['--self-test']);
    await assert.rejects(exec(exe, ['--unknown']), { code: 3 });
  },
);
