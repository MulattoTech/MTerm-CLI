// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-win32-file-id; 2026-11-16-chat-continuity-reparse-denial (OpenAI / GPT-6; self-reported)
import nodeTest from 'node:test';

// Needs Windows (named pipes, DPAPI, whoami, NT paths).
const test = process.platform === 'win32' ? nodeTest : nodeTest.skip;
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, symlink, writeFile, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(
  new URL('../scripts/conversation-retention-native-file-id-probe.ps1', import.meta.url),
);
const invoke = (path) => {
  const result = spawnSync('pwsh', ['-NoProfile', '-File', script, '-DirectoryPath', path], {
    encoding: 'utf8',
    timeout: 15000,
  });
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout.trim());
};
test('native FileIdInfo is stable for an existing directory and distinct for another', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'mterm-win32-id-')));
  const other = join(root, 'other');
  await mkdir(other);
  const first = invoke(root);
  const repeat = invoke(root);
  const second = invoke(other);
  assert.equal(first.verified, true);
  assert.equal(first.authorizesMutation, false);
  assert.match(first.fingerprint, /^[a-f0-9]{64}$/);
  assert.equal(first.fingerprint, repeat.fingerprint);
  assert.notEqual(first.fingerprint, second.fingerprint);
  assert.ok(!JSON.stringify(first).includes(root));
});
test('missing, file and relative target fail closed', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'mterm-win32-id-')));
  const file = join(root, 'file.txt');
  await writeFile(file, 'test');
  for (const path of [join(root, 'missing'), file, '.']) {
    const result = invoke(path);
    assert.deepEqual(result, { verified: false, reason: 'unavailable', authorizesMutation: false });
  }
});
test('leaf junction and junction-parent traversal fail closed', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'mterm-win32-id-')));
  const target = join(root, 'target');
  const link = join(root, 'junction');
  await mkdir(target);
  await mkdir(join(target, 'child'));
  await symlink(target, link, 'junction');
  for (const path of [link, join(link, 'child')]) {
    assert.deepEqual(invoke(path), { verified: false, reason: 'unavailable', authorizesMutation: false });
  }
});
test('native evidence never grants ACL mutation', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'mterm-win32-id-')));
  const result = invoke(root);
  assert.equal(result.authorizesMutation, false);
  assert.equal(result.verified, true);
});
