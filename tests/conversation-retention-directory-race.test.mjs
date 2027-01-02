// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-directory-race (OpenAI / GPT-6; self-reported)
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

const root = () => mkdtemp(join(tmpdir(), 'mterm-dirrace-'));

test('before/after pathname samples detect persistent replacement', async () => {
  const directory = await root(),
    target = join(directory, 'target'),
    displaced = join(directory, 'displaced');
  await mkdir(target);
  const before = await observeDirectoryIdentity(target);
  await rename(target, displaced);
  await mkdir(target);
  const after = await observeDirectoryIdentity(target);
  assert.deepEqual(compareDirectoryIdentity(before, after), { stable: false, reason: 'changed_observation' });
});

test('ABA replacement and restoration exposes pathname-snapshot blind spot', async () => {
  const directory = await root(),
    target = join(directory, 'target');
  const original = join(directory, 'original'),
    temporary = join(directory, 'temporary'),
    swapped = join(directory, 'swapped');
  await mkdir(target);
  await mkdir(temporary);
  const before = await observeDirectoryIdentity(target);
  await rename(target, original);
  await rename(temporary, target);
  const during = await observeDirectoryIdentity(target);
  assert.deepEqual(compareDirectoryIdentity(before, during), {
    stable: false,
    reason: 'changed_observation',
  });
  await rename(target, swapped);
  await rename(original, target);
  const after = await observeDirectoryIdentity(target);
  // The same endpoint fingerprint cannot prove the path remained fixed between observations.
  assert.deepEqual(compareDirectoryIdentity(before, after), { stable: true, reason: 'same_observation' });
  assert.equal((await stat(swapped)).isDirectory(), true);
});

test('a stable pathname observation is not an authorization token', async () => {
  const directory = await root();
  const before = await observeDirectoryIdentity(directory);
  const after = await observeDirectoryIdentity(directory);
  const diagnostic = compareDirectoryIdentity(before, after);
  assert.equal(diagnostic.stable, true);
  assert.equal('applyAuthorized' in diagnostic, false);
  assert.equal('targetIdentityPinned' in diagnostic, false);
});
