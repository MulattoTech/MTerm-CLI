// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-consent-admin (OpenAI / GPT-6; self-reported)
import nodeTest from 'node:test';

// A Windows feature: permissions, DPAPI, named pipes and NT paths.
const test = process.platform === 'win32' ? nodeTest : nodeTest.skip;
import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { OwnerGapConsentAdministration } from '../dist/conversation-retention-consent-admin.js';
import { DurableGapAuthority } from '../dist/conversation-retention-authority.js';

const root = () => mkdtemp(join(tmpdir(), 'mterm-consentadmin-'));

test('denied owner receives same error before request parsing or disk access', async () => {
  const directory = await root(),
    admin = new OwnerGapConsentAdministration({
      localRoot: directory,
      ownerCheck: () => false,
    });
  assert.deepEqual(await admin.execute({ type: 'grant' }), { ok: false, error: 'unauthorized' });
  assert.deepEqual(await admin.execute(null), { ok: false, error: 'unauthorized' });
  assert.equal(await new DurableGapAuthority(directory).snapshot(), null);
});

test('throwing owner verifier refuses grant without leaking exceptions', async () => {
  const directory = await root();
  const admin = new OwnerGapConsentAdministration({
    localRoot: directory,
    ownerCheck: () => {
      throw new Error('private verifier failure');
    },
  });
  assert.deepEqual(await admin.execute({ type: 'grant' }), { ok: false, error: 'unauthorized' });
  assert.equal(await new DurableGapAuthority(directory).snapshot(), null);
});

test('strict request schema denies extra keys and malformed exclusions', async () => {
  const directory = await root(),
    admin = new OwnerGapConsentAdministration({
      localRoot: directory,
      ownerCheck: async () => true,
    });
  for (const request of [
    null,
    { type: 'grant', root: 'C:\\other' },
    { type: 'exclude', conversationId: '../escape' },
    { type: 'exclude' },
    { type: 'status', epoch: 'secret' },
    { type: 'unknown' },
  ])
    assert.deepEqual(await admin.execute(request), { ok: false, error: 'invalid_request' });
  assert.equal(await new DurableGapAuthority(directory).snapshot(), null);
});

test('explicit owner grant, exclusion and revocation persist with no raw paths', async () => {
  const directory = await root(),
    admin = new OwnerGapConsentAdministration({
      localRoot: directory,
      ownerCheck: () => true,
    });
  const before = await admin.execute({ type: 'status' });
  assert.deepEqual(before, { ok: true, enabled: false, exclusions: 0 });
  const granted = await admin.execute({ type: 'grant' });
  assert.equal(granted.ok, true);
  assert.match(granted.epoch, /^[0-9a-f-]{36}$/);
  assert.deepEqual(await admin.execute({ type: 'exclude', conversationId: 'abc' }), { ok: true });
  assert.deepEqual(await admin.execute({ type: 'status' }), { ok: true, enabled: true, exclusions: 1 });
  assert.deepEqual(await admin.execute({ type: 'revoke' }), { ok: true });
  assert.deepEqual(
    await new OwnerGapConsentAdministration({ localRoot: directory, ownerCheck: () => true }).execute({
      type: 'status',
    }),
    { ok: true, enabled: false, exclusions: 1 },
  );
  await assert.rejects(
    new DurableGapAuthority(directory).withAuthorizedWrite(granted.epoch, 'abc', async () => 1),
    /denied/,
  );
});

test('concurrent owner revoke serializes with an active authorized writer', async () => {
  const directory = await root(),
    authority = new DurableGapAuthority(directory);
  const admin = new OwnerGapConsentAdministration({ localRoot: directory, ownerCheck: () => true });
  const granted = await admin.execute({ type: 'grant' });
  assert.equal(granted.ok, true);
  let release, started;
  const ready = new Promise((resolve) => {
    started = resolve;
  });
  const pending = new Promise((resolve) => {
    release = resolve;
  });
  const writing = authority.withAuthorizedWrite(granted.epoch, 'abc', async () => {
    started();
    await pending;
    return 'done';
  });
  await ready;
  let finished = false;
  const revoke = admin.execute({ type: 'revoke' }).then((result) => {
    finished = true;
    return result;
  });
  await Promise.resolve();
  assert.equal(finished, false);
  release();
  assert.equal(await writing, 'done');
  assert.deepEqual(await revoke, { ok: true });
  await assert.rejects(
    authority.withAuthorizedWrite(granted.epoch, 'abc', async () => 1),
    /denied/,
  );
});

test('corrupt durable consent returns sanitized unavailable and cannot be re-granted', async () => {
  const directory = await root(),
    authority = new DurableGapAuthority(directory);
  await authority.grant();
  await writeFile(join(directory, 'coverage-authority', 'consent.v1.json'), '{invalid');
  const admin = new OwnerGapConsentAdministration({
    localRoot: directory,
    ownerCheck: () => true,
  });
  for (const type of ['status', 'grant', 'revoke']) {
    assert.deepEqual(await admin.execute({ type }), { ok: false, error: 'unavailable' });
  }
});
