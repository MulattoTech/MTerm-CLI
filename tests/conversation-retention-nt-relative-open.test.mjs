// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-nt-relative-open; 2026-11-16-chat-continuity-held-child-attributes; 2026-11-16-chat-continuity-parent-root-trace (OpenAI / GPT-6; self-reported)
import nodeTest from 'node:test';

// Needs Windows (named pipes, DPAPI, whoami, NT paths).
const test = process.platform === 'win32' ? nodeTest : nodeTest.skip;
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, symlink, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(
  new URL('../scripts/conversation-retention-nt-relative-open.ps1', import.meta.url),
);
const invoke = (parent, child) => {
  const result = spawnSync(
    'pwsh',
    ['-NoProfile', '-File', script, '-ParentDirectory', parent, '-ChildName', child],
    { encoding: 'utf8', timeout: 15000 },
  );
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout.trim());
};
const denial = { relativeOpenVerified: false, reason: 'unavailable', authorizesMutation: false };
test('read-only relative child open yields stable native handle identity', async () => {
  const parent = await realpath(await mkdtemp(join(tmpdir(), 'mterm-relative-')));
  await mkdir(join(parent, 'child'));
  const a = invoke(parent, 'child');
  const b = invoke(parent, 'child');
  assert.equal(a.relativeOpenVerified, true);
  assert.equal(a.authorizesMutation, false);
  assert.match(a.fingerprint, /^[a-f0-9]{64}$/);
  assert.equal(a.fingerprint, b.fingerprint);
  assert.ok(!JSON.stringify(a).includes(parent));
});
test('traversal, missing and file children deny', async () => {
  const parent = await realpath(await mkdtemp(join(tmpdir(), 'mterm-relative-')));
  await writeFile(join(parent, 'file'), 'synthetic');
  for (const child of ['..', '.', 'missing', 'file', 'a\\b', '../escape', ''])
    assert.deepEqual(invoke(parent, child), denial);
});
test('namespace aliases and trailing-space names fail closed', async () => {
  const parent = await realpath(await mkdtemp(join(tmpdir(), 'mterm-relative-')));
  await mkdir(join(parent, 'child'));
  for (const child of ['child ', 'child.', 'child:', '\\\\?\\C:', '\\??\\C:', 'a/b', 'a\\\\b']) {
    assert.deepEqual(invoke(parent, child), denial);
  }
});
test('missing, file and relative parents fail closed', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'mterm-relative-')));
  const file = join(root, 'parent.txt');
  await writeFile(file, 'fixture');
  for (const parent of [join(root, 'missing'), file, '.']) {
    assert.deepEqual(invoke(parent, 'child'), denial);
  }
});
test('junction parent and leaf deny', async () => {
  const parent = await realpath(await mkdtemp(join(tmpdir(), 'mterm-relative-')));
  const real = join(parent, 'real');
  await mkdir(real);
  await mkdir(join(real, 'child'));
  await symlink(real, join(parent, 'link'), 'junction');
  assert.deepEqual(invoke(join(parent, 'link'), 'child'), denial);
  assert.deepEqual(invoke(parent, 'link'), denial);
});
