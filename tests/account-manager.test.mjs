// SPDX-License-Identifier: MIT
// AI-Change: 2027-01-02-account-manager (Anthropic / Claude; self-reported)
// The account manager runs from wherever it is checked out, and its own offline check passes.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const dir = path.resolve(import.meta.dirname, '..', 'account-manager');

test('no script depends on the folder it was first written in', async () => {
  for (const name of await fs.readdir(dir)) {
    if (!/\.(ps1|mjs|cmd|vbs|xaml)$/.test(name)) continue;
    const text = await fs.readFile(path.join(dir, name), 'utf8');
    assert.doesNotMatch(text, /H:\\{1,2}MTechLabs\\{1,2}DC-Account-Manager|MulattoTechBox/, name);
  }
});

test(
  'the offline usage meter check passes',
  { skip: process.platform !== 'win32' && 'Windows only' },
  async () => {
    await exec('pwsh', ['-NoProfile', '-STA', '-File', path.join(dir, 'Test-UsageMeter.ps1')]);
  },
);
