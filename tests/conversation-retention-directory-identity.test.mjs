// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-directory-identity (OpenAI / GPT-6; self-reported)
import nodeTest from 'node:test';

// Needs Windows (named pipes, DPAPI, whoami, NT paths).
const test = process.platform === 'win32' ? nodeTest : nodeTest.skip;
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rename, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  observeDirectoryIdentity,
  compareDirectoryIdentity,
} from '../dist/conversation-retention-directory-identity.js';

const root = () => mkdtemp(join(tmpdir(), 'mterm-diridentity-'));

test('stable disposable Windows directory produces opaque repeatable identity', async () => {
  const directory = await root();
  const one = await observeDirectoryIdentity(directory),
    two = await observeDirectoryIdentity(directory);
  assert.deepEqual(one, two);
  assert.equal(one.available, true);
  assert.match(one.fingerprint, /^[0-9a-f]{64}$/);
  assert.deepEqual(compareDirectoryIdentity(one, two), { stable: true, reason: 'same_observation' });
  assert.ok(!JSON.stringify(one).includes(directory));
});
test('renamed and replaced directory changes observed identity', async () => {
  const directory = await root(),
    parent = join(directory, 'parent'),
    replacement = join(directory, 'old-parent');
  await mkdir(parent);
  const before = await observeDirectoryIdentity(parent);
  await rename(parent, replacement);
  await mkdir(parent);
  const after = await observeDirectoryIdentity(parent);
  assert.deepEqual(compareDirectoryIdentity(before, after), { stable: false, reason: 'changed_observation' });
  assert.equal((await stat(replacement)).isDirectory(), true);
});
test('missing, non-directory and relative paths fail closed', async () => {
  const directory = await root();
  await assert.rejects(observeDirectoryIdentity('relative'), /absolute local path/i);
  const missing = await observeDirectoryIdentity(join(directory, 'missing'));
  assert.deepEqual(missing, { available: false, reason: 'unavailable' });
  assert.deepEqual(compareDirectoryIdentity(missing, missing), { stable: false, reason: 'unavailable' });
});
test('synthetic malformed comparison refuses stability assertion', () => {
  const valid = { available: true, fingerprint: 'f'.repeat(64) };
  assert.deepEqual(compareDirectoryIdentity(valid, { available: true, fingerprint: 'bad' }), {
    stable: false,
    reason: 'unavailable',
  });
  assert.deepEqual(compareDirectoryIdentity(null, valid), { stable: false, reason: 'unavailable' });
});
