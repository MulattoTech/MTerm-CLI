// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-authority-path (OpenAI / GPT-6; self-reported)
import nodeTest from 'node:test';

// A Windows feature: permissions, DPAPI, named pipes and NT paths.
const test = process.platform === 'win32' ? nodeTest : nodeTest.skip;
import assert from 'node:assert/strict';
import { mkdtemp, link, symlink, writeFile, readFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DurableGapAuthority } from '../dist/conversation-retention-authority.js';

const root = () => mkdtemp(join(tmpdir(), 'mterm-authpath-'));
test('hard-linked consent file refuses replay, grant and authorized writes', async () => {
  const directory = await root(),
    authority = new DurableGapAuthority(directory);
  const epoch = await authority.grant();
  const file = join(directory, 'coverage-authority', 'consent.v1.json');
  const alias = join(directory, 'consent-alias.json');
  await link(file, alias);
  const original = await readFile(file, 'utf8');
  await assert.rejects(authority.snapshot(), /Unsafe durable gap authority path/);
  await assert.rejects(authority.grant(), /Unsafe durable gap authority path/);
  await assert.rejects(
    authority.withAuthorizedWrite(epoch, 'abc', async () => 1),
    /Unsafe durable gap authority path/,
  );
  assert.equal(await readFile(alias, 'utf8'), original);
});

test('link-based parent root fails closed when OS permits fixture creation', async (t) => {
  const directory = await root(),
    real = join(directory, 'real'),
    linked = join(directory, 'linked');
  await mkdir(real);
  try {
    await symlink(real, linked, 'junction');
  } catch (error) {
    if (error.code !== 'EPERM') throw error;
    t.diagnostic('Windows EPERM prevented junction fixture; path-specific assertion unverified.');
    return;
  }
  await assert.rejects(new DurableGapAuthority(linked).grant(), /Unsafe durable gap authority path/);
});

test('nested ancestor link is refused rather than only checking final root', async (t) => {
  const directory = await root(),
    real = join(directory, 'real'),
    linked = join(directory, 'linked');
  await mkdir(join(real, 'nested'), { recursive: true });
  try {
    await symlink(real, linked, 'junction');
  } catch (error) {
    if (error.code !== 'EPERM') throw error;
    t.diagnostic('Windows EPERM prevented nested junction fixture; path-specific assertion unverified.');
    return;
  }
  await assert.rejects(
    new DurableGapAuthority(join(linked, 'nested')).grant(),
    /Unsafe durable gap authority path/,
  );
});

test('non-file consent target and malformed state refuse without replacement', async () => {
  const directory = await root(),
    authority = new DurableGapAuthority(directory);
  await authority.snapshot();
  const file = join(directory, 'coverage-authority', 'consent.v1.json');
  await mkdir(file);
  await assert.rejects(authority.grant(), /Unsafe durable gap authority path/);
  const other = await root(),
    gate = new DurableGapAuthority(other);
  await gate.snapshot();
  await writeFile(join(other, 'coverage-authority', 'consent.v1.json'), 'broken');
  await assert.rejects(gate.revoke(), /Invalid durable/);
});
