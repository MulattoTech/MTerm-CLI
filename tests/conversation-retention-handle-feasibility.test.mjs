// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-handle-feasibility (OpenAI / GPT-6; self-reported)
import nodeTest from 'node:test';

// Needs Windows (named pipes, DPAPI, whoami, NT paths).
const test = process.platform === 'win32' ? nodeTest : nodeTest.skip;
import assert from 'node:assert/strict';
import { mkdtemp, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { probeReadOnlyDirectoryHandle } from '../dist/conversation-retention-handle-feasibility.js';

const root = () => mkdtemp(join(tmpdir(), 'mterm-handleprobe-'));
test('read-only Windows directory handle provides bounded positive fstat evidence', async () => {
  const directory = await root();
  const result = await probeReadOnlyDirectoryHandle(directory);
  assert.equal(result.opened, true);
  assert.equal(result.handleStatDirectory, true);
  assert.equal(result.identityAtObservation, 'matched');
  assert.equal(result.nativeFileIdInfoVerified, false);
  assert.equal(result.authorizesMutation, false);
  assert.ok(!JSON.stringify(result).includes(directory));
});
test('missing and non-directory targets refuse handle capability', async () => {
  const directory = await root();
  const missing = await probeReadOnlyDirectoryHandle(join(directory, 'missing'));
  assert.deepEqual(missing, {
    opened: false,
    reason: 'unavailable',
    nativeFileIdInfoVerified: false,
    authorizesMutation: false,
  });
  const ordinaryFile = join(directory, 'file');
  await import('node:fs/promises').then((fs) => fs.writeFile(ordinaryFile, 'fixture'));
  assert.equal((await probeReadOnlyDirectoryHandle(ordinaryFile)).opened, false);
});
test('invalid and relative arguments fail closed without probing outside a root', async () => {
  for (const value of ['', '.', 'relative', null])
    await assert.rejects(probeReadOnlyDirectoryHandle(value), /absolute local path/i);
});
test('open handle does not claim durable identity or ACL authorization', async () => {
  const directory = await root();
  const result = await probeReadOnlyDirectoryHandle(directory);
  assert.equal(result.nativeFileIdInfoVerified, false);
  assert.equal(result.authorizesMutation, false);
  assert.equal((await stat(directory)).isDirectory(), true);
});
