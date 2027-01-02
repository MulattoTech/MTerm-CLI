// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-guarded-factory (OpenAI / GPT-6; self-reported)
import nodeTest from 'node:test';

// A Windows feature: permissions, DPAPI, named pipes and NT paths.
const test = process.platform === 'win32' ? nodeTest : nodeTest.skip;
import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createGuardedCoverageGapBridge,
  createProductionIntentCoverageGapBridge,
} from '../dist/conversation-retention-guarded-factory.js';
import { DurableGapAuthority } from '../dist/conversation-retention-authority.js';
import { LocalCoverageGapJournal } from '../dist/conversation-retention-gap-store.js';
import { SyntheticTabLifecycle } from '../dist/conversation-retention-tab-lifecycle.js';

const root = () => mkdtemp(join(tmpdir(), 'mterm-guardedfactory-'));
const at = '2026-11-16T19:00:00.000Z';
const observe = (lifecycle, id, tab) => {
  lifecycle.navigate(tab, 'https://chatgpt.com/c/' + id, at);
  lifecycle.notVisible(tab, at);
};

test('factory denies absent consent and never silently grants recording', async () => {
  const directory = await root(),
    lifecycle = new SyntheticTabLifecycle();
  await assert.rejects(
    createGuardedCoverageGapBridge({
      root: directory,
      lifecycle,
      epoch: '00000000-0000-4000-8000-000000000000',
    }),
    /denied/,
  );
  assert.equal(await new DurableGapAuthority(directory).snapshot(), null);
  assert.equal(lifecycle.isPersistenceAllowed(null), false);
});

test('factory refuses missing or malformed authorization arguments', async () => {
  const directory = await root(),
    lifecycle = new SyntheticTabLifecycle();
  await assert.rejects(createGuardedCoverageGapBridge({ root: directory, lifecycle }), /epoch/i);
  await assert.rejects(createGuardedCoverageGapBridge({ root: '', lifecycle, epoch: 'invalid' }), /root/i);
  await assert.rejects(
    createGuardedCoverageGapBridge({ root: directory, lifecycle: null, epoch: 'invalid' }),
    /lifecycle/i,
  );
});

test('factory rejects corrupt consent without replacing it', async () => {
  const directory = await root(),
    authority = new DurableGapAuthority(directory);
  const epoch = await authority.grant();
  const file = join(directory, 'coverage-authority', 'consent.v1.json');
  await writeFile(file, 'broken');
  await assert.rejects(
    createGuardedCoverageGapBridge({ root: directory, lifecycle: new SyntheticTabLifecycle(), epoch }),
    /Invalid durable/,
  );
  assert.equal((await new LocalCoverageGapJournal(directory).replay()).records.length, 0);
});

test('factory binds actual append and consent to one root across restarts', async () => {
  const directory = await root(),
    authority = new DurableGapAuthority(directory);
  const epoch = await authority.grant(),
    lifecycle = new SyntheticTabLifecycle();
  const bridge = await createGuardedCoverageGapBridge({ root: directory, lifecycle, epoch });
  observe(lifecycle, 'abc', 'one');
  assert.equal((await bridge.flush()).persisted, 1);
  await new DurableGapAuthority(directory).revoke();
  await assert.rejects(
    createGuardedCoverageGapBridge({ root: directory, lifecycle: new SyntheticTabLifecycle(), epoch }),
    /denied/,
  );
  observe(lifecycle, 'def', 'two');
  await assert.rejects(bridge.flush(), /denied/);
  assert.equal((await new LocalCoverageGapJournal(directory).replay()).records.length, 1);
});

test('competing guarded factory instances respect durable exclusion', async () => {
  const directory = await root(),
    authority = new DurableGapAuthority(directory);
  const epoch = await authority.grant();
  const firstLife = new SyntheticTabLifecycle(),
    secondLife = new SyntheticTabLifecycle();
  const first = await createGuardedCoverageGapBridge({ root: directory, lifecycle: firstLife, epoch });
  const second = await createGuardedCoverageGapBridge({ root: directory, lifecycle: secondLife, epoch });
  observe(firstLife, 'abc', 'one');
  assert.equal((await first.flush()).persisted, 1);
  await first.excludeConversation('abc');
  observe(secondLife, 'abc', 'two');
  await assert.rejects(second.flush(), /denied/);
  assert.equal((await new LocalCoverageGapJournal(directory).replay()).records.length, 1);
});

test('separate Node process refuses stale epoch after owner revocation', async () => {
  const directory = await root(),
    authority = new DurableGapAuthority(directory);
  const epoch = await authority.grant();
  await authority.revoke();
  const childSource = `
    import { createGuardedCoverageGapBridge } from './dist/conversation-retention-guarded-factory.js';
    import { SyntheticTabLifecycle } from './dist/conversation-retention-tab-lifecycle.js';
    try {
      await createGuardedCoverageGapBridge({
        root: process.argv[1], epoch: process.argv[2], lifecycle: new SyntheticTabLifecycle()
      });
      process.exitCode = 2;
    } catch (error) {
      if (!String(error.message).includes('denied')) process.exitCode = 3;
    }
  `;
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', childSource, directory, epoch], {
    cwd: process.cwd(),
    encoding: 'utf8',
    timeout: 10000,
  });
  assert.equal(child.status, 0, child.stderr);
  assert.equal((await new LocalCoverageGapJournal(directory).replay()).records.length, 0);
});

test('production-intent construction rejects inherited Windows ACL without granting', async () => {
  const directory = await root(),
    authority = new DurableGapAuthority(directory);
  const epoch = await authority.grant();
  const before = await authority.snapshot();
  const lifecycle = new SyntheticTabLifecycle();
  await assert.rejects(
    createProductionIntentCoverageGapBridge({ root: directory, lifecycle, epoch }),
    /ACL admission denied/,
  );
  assert.equal(lifecycle.isPersistenceAllowed(null), false);
  assert.deepEqual(await authority.snapshot(), before);
  assert.equal((await new LocalCoverageGapJournal(directory).replay()).records.length, 0);
});

test('production-intent construction never falls back after absent or malformed owner evidence', async () => {
  const directory = await root(),
    lifecycle = new SyntheticTabLifecycle();
  await assert.rejects(
    createProductionIntentCoverageGapBridge({
      root: directory,
      lifecycle,
      epoch: '00000000-0000-4000-8000-000000000000',
    }),
    /ACL admission denied/,
  );
  await assert.rejects(
    createProductionIntentCoverageGapBridge({ root: '', lifecycle, epoch: 'bad' }),
    /root/i,
  );
  assert.equal(lifecycle.isPersistenceAllowed(null), false);
});
