// SPDX-License-Identifier: MIT
// The feature has open consent and privacy findings (docs/SECURITY.md); nothing may enable it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';

test('no program entry or tool imports conversation retention', async () => {
  const root = new URL('../src/', import.meta.url);
  const offenders = [];
  for (const name of await readdir(root, { recursive: true })) {
    const file = name.replaceAll('\\', '/');
    if (!file.endsWith('.ts') || file.startsWith('conversation-retention')) continue;
    if ((await readFile(new URL(file, root), 'utf8')).includes('conversation-retention'))
      offenders.push(file);
  }
  assert.deepEqual(offenders, []);
});
