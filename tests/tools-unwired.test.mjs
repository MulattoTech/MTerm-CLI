// SPDX-License-Identifier: MIT
// These modules have no permission gate yet (docs/SECURITY.md); no command or tool list may load them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { powerShellLiteral } from '../dist/tools/desktop.js';

test('only the opt-in browser module is loaded by a program entry or tool', async () => {
  const root = new URL('../src/', import.meta.url);
  const offenders = [];
  for (const name of await readdir(root, { recursive: true })) {
    const file = name.replaceAll('\\', '/');
    if (!file.endsWith('.ts') || file.startsWith('tools/')) continue;
    const loaded =
      (await readFile(new URL(file, root), 'utf8')).match(/(?:from |import\()'\.\/tools\/[^']+'/g) ?? [];
    for (const line of loaded) if (!line.endsWith("/browser.js'")) offenders.push(file + ' ' + line);
  }
  assert.deepEqual(offenders, []);
});

test('desktop script values stay literal text', () => {
  assert.equal(powerShellLiteral('$(calc) `n "x"'), '\'$(calc) `n "x"\'');
  assert.equal(powerShellLiteral("a'b\u2019c"), "'a''b\u2019\u2019c'");
});
