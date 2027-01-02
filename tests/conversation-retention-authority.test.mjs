// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-authority (OpenAI / GPT-6; self-reported)
import nodeTest from 'node:test';

// A Windows feature: permissions, DPAPI, named pipes and NT paths.
const test = process.platform === 'win32' ? nodeTest : nodeTest.skip;
import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DurableGapAuthority } from '../dist/conversation-retention-authority.js';

const root = () => mkdtemp(join(tmpdir(), 'mterm-gapauthority-'));

test('missing consent refuses writes and is not initialized as enabled', async () => {
  const dir = await root(),
    gate = new DurableGapAuthority(dir);
  assert.equal(await gate.snapshot(), null);
  await assert.rejects(
    gate.withAuthorizedWrite('00000000-0000-4000-8000-000000000000', 'abc', async () => 1),
    /denied/,
  );
  assert.equal(await gate.snapshot(), null);
});

test('explicit grant persists across restart and revocation invalidates old epoch', async () => {
  const dir = await root(),
    gate = new DurableGapAuthority(dir);
  const epoch = await gate.grant();
  assert.equal(await new DurableGapAuthority(dir).withAuthorizedWrite(epoch, 'abc', async () => 42), 42);
  await new DurableGapAuthority(dir).revoke();
  assert.equal((await gate.snapshot()).enabled, false);
  await assert.rejects(
    gate.withAuthorizedWrite(epoch, 'abc', async () => 1),
    /denied/,
  );
  const next = await gate.grant();
  assert.notEqual(next, epoch);
  await assert.rejects(
    gate.withAuthorizedWrite(epoch, 'abc', async () => 1),
    /denied/,
  );
});

test('per-conversation opt-out persists and cannot be erased by later grant', async () => {
  const dir = await root(),
    gate = new DurableGapAuthority(dir);
  const epoch = await gate.grant();
  await gate.exclude('abc');
  await assert.rejects(
    gate.withAuthorizedWrite(epoch, 'abc', async () => 1),
    /denied/,
  );
  const next = await new DurableGapAuthority(dir).grant();
  await assert.rejects(
    gate.withAuthorizedWrite(next, 'abc', async () => 1),
    /denied/,
  );
  assert.equal(await gate.withAuthorizedWrite(next, 'other', async () => 7), 7);
});

test('revocation waits for in-flight write and no stale callback begins afterward', async () => {
  const dir = await root(),
    first = new DurableGapAuthority(dir),
    second = new DurableGapAuthority(dir);
  const epoch = await first.grant();
  let release, started;
  const ready = new Promise((resolve) => {
    started = resolve;
  });
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const writing = first.withAuthorizedWrite(epoch, 'abc', async () => {
    started();
    await gate;
    return 'done';
  });
  await ready;
  let revoked = false;
  const revoking = second.revoke().then(() => {
    revoked = true;
  });
  await Promise.resolve();
  assert.equal(revoked, false);
  release();
  assert.equal(await writing, 'done');
  await revoking;
  assert.equal(revoked, true);
  await assert.rejects(
    first.withAuthorizedWrite(epoch, 'abc', async () => 'wrong'),
    /denied/,
  );
});

test('corrupt authority fails closed without replacing it', async () => {
  const dir = await root(),
    gate = new DurableGapAuthority(dir);
  const epoch = await gate.grant();
  const path = join(dir, 'coverage-authority', 'consent.v1.json');
  await writeFile(path, '{"enabled":true}');
  await assert.rejects(
    gate.withAuthorizedWrite(epoch, 'abc', async () => 1),
    /Invalid durable/,
  );
  await assert.rejects(gate.grant(), /Invalid durable/);
  await assert.rejects(gate.revoke(), /Invalid durable/);
});

test('exclusion serializes behind active write and blocks stale epoch', async () => {
  const dir = await root(),
    gate = new DurableGapAuthority(dir);
  const epoch = await gate.grant();
  let release, started;
  const ready = new Promise((resolve) => {
    started = resolve;
  });
  const block = new Promise((resolve) => {
    release = resolve;
  });
  const writing = gate.withAuthorizedWrite(epoch, 'abc', async () => {
    started();
    await block;
    return 1;
  });
  await ready;
  const excluding = new DurableGapAuthority(dir).exclude('abc');
  release();
  assert.equal(await writing, 1);
  await excluding;
  await assert.rejects(
    gate.withAuthorizedWrite(epoch, 'abc', async () => 2),
    /denied/,
  );
});
