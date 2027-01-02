// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-gap-bridge (OpenAI / GPT-6; self-reported)
import nodeTest from 'node:test';

// A Windows feature: permissions, DPAPI, named pipes and NT paths.
const test = process.platform === 'win32' ? nodeTest : nodeTest.skip;
import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DurableGapAuthority } from '../dist/conversation-retention-authority.js';
import { LocalCoverageGapJournal } from '../dist/conversation-retention-gap-store.js';
import { OptInCoverageGapBridge } from '../dist/conversation-retention-gap-bridge.js';
import { SyntheticTabLifecycle } from '../dist/conversation-retention-tab-lifecycle.js';

const at = '2026-11-16T19:00:00.000Z';
const url = (id) => 'https://chatgpt.com/c/' + id;
const folder = () => mkdtemp(join(tmpdir(), 'mterm-gapbridge-'));
const fixture = async () => {
  const root = await folder(),
    lifecycle = new SyntheticTabLifecycle(),
    journal = new LocalCoverageGapJournal(root);
  return { root, lifecycle, journal, bridge: new OptInCoverageGapBridge(lifecycle, journal) };
};

test('disabled lifecycle persists nothing even after navigation and tab close', async () => {
  const { lifecycle, bridge, journal } = await fixture();
  lifecycle.navigate('tab1', url('abc'), at);
  lifecycle.close('tab1', at);
  assert.deepEqual(await bridge.flush(), { persisted: 0, pending: 0 });
  assert.equal((await journal.replay()).records.length, 0);
});

test('enabled synthetic gaps persist only sanitized metadata across restart', async () => {
  const { root, lifecycle, bridge } = await fixture();
  lifecycle.enable();
  lifecycle.navigate('tab1', url('abc'), at);
  lifecycle.notVisible('tab1', at);
  lifecycle.close('tab1', at);
  assert.deepEqual(await bridge.flush(), { persisted: 2, pending: 0 });
  assert.deepEqual(await bridge.flush(), { persisted: 0, pending: 0 });
  const replay = await new LocalCoverageGapJournal(root).replay();
  assert.deepEqual(
    replay.records.map((record) => record.reason),
    ['not_visible', 'tab_closed'],
  );
  const raw = await readFile(join(root, 'coverage-gaps', 'gaps.v2.jsonl'), 'utf8');
  assert.ok(!raw.includes('private message'));
  assert.ok(!raw.includes('https://chatgpt.com'));
});

test('per-conversation opt-out drops queued gaps and prevents new gaps', async () => {
  const { lifecycle, bridge, journal } = await fixture();
  lifecycle.enable();
  lifecycle.navigate('tab1', url('abc'), at);
  lifecycle.notVisible('tab1', at);
  lifecycle.excludeConversation('abc');
  lifecycle.close('tab1', at);
  assert.deepEqual(await bridge.flush(), { persisted: 0, pending: 0 });
  assert.equal((await journal.replay()).records.length, 0);
});

test('disable before flush clears pending and refuses file persistence', async () => {
  const { lifecycle, bridge, journal } = await fixture();
  lifecycle.enable();
  lifecycle.navigate('tab1', url('abc'), at);
  lifecycle.notVisible('tab1', at);
  lifecycle.disable();
  assert.deepEqual(await bridge.flush(), { persisted: 0, pending: 0 });
  assert.equal((await journal.replay()).records.length, 0);
});

test('journal failure retains pending gap for later explicit retry', async () => {
  const { lifecycle, journal, bridge } = await fixture();
  lifecycle.enable();
  lifecycle.navigate('tab1', url('abc'), at);
  lifecycle.notVisible('tab1', at);
  const append = journal.append.bind(journal);
  journal.append = async () => {
    throw new Error('synthetic disk refusal');
  };
  await assert.rejects(bridge.flush(), /disk refusal/);
  assert.equal(lifecycle.coverageGaps().length, 1);
  journal.append = append;
  assert.deepEqual(await bridge.flush(), { persisted: 1, pending: 0 });
});

test('retry after persisted append but failed acknowledgment does not duplicate gap', async () => {
  const { lifecycle, bridge, journal } = await fixture();
  bridge.enable();
  lifecycle.navigate('tab1', url('abc'), at);
  lifecycle.notVisible('tab1', at);
  const ack = lifecycle.acknowledgeGap.bind(lifecycle);
  let failOnce = true;
  lifecycle.acknowledgeGap = (gap) => {
    if (failOnce) {
      failOnce = false;
      throw new Error('synthetic acknowledgment crash');
    }
    return ack(gap);
  };
  await assert.rejects(bridge.flush(), /acknowledgment crash/);
  assert.equal(lifecycle.coverageGaps().length, 1);
  assert.deepEqual(await bridge.flush(), { persisted: 1, pending: 0 });
  assert.equal((await journal.replay()).records.length, 1);
});

test('disable waits for in-flight write and prevents subsequent queued writes', async () => {
  const { lifecycle, bridge, journal } = await fixture();
  bridge.enable();
  lifecycle.navigate('tab1', url('abc'), at);
  lifecycle.notVisible('tab1', at);
  lifecycle.close('tab1', at);
  const original = journal.append.bind(journal);
  let release;
  let started;
  const ready = new Promise((resolve) => {
    started = resolve;
  });
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  journal.append = async (gap) => {
    started();
    await gate;
    return original(gap);
  };
  const flushing = bridge.flush();
  await ready;
  let completed = false;
  const disabling = bridge.disable().then(() => {
    completed = true;
  });
  await Promise.resolve();
  assert.equal(completed, false);
  release();
  await Promise.all([flushing, disabling]);
  assert.equal(completed, true);
  assert.equal((await journal.replay()).records.length, 1);
  assert.deepEqual(await bridge.flush(), { persisted: 0, pending: 0 });
});

test('conversation exclusion waits for in-flight write then blocks that conversation', async () => {
  const { lifecycle, bridge, journal } = await fixture();
  bridge.enable();
  lifecycle.navigate('tab1', url('abc'), at);
  lifecycle.notVisible('tab1', at);
  lifecycle.close('tab1', at);
  const original = journal.append.bind(journal);
  let release;
  let started;
  const ready = new Promise((resolve) => {
    started = resolve;
  });
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  journal.append = async (gap) => {
    started();
    await gate;
    return original(gap);
  };
  const flushing = bridge.flush();
  await ready;
  let completed = false;
  const excluding = bridge.excludeConversation('abc').then(() => {
    completed = true;
  });
  await Promise.resolve();
  assert.equal(completed, false);
  release();
  await Promise.all([flushing, excluding]);
  assert.equal(completed, true);
  assert.equal((await journal.replay()).records.length, 1);
  assert.deepEqual(await bridge.flush(), { persisted: 0, pending: 0 });
});

test('durable bridge refuses implicit enable and absent consent', async () => {
  const root = await folder(),
    lifecycle = new SyntheticTabLifecycle();
  const authority = new DurableGapAuthority(root);
  const journal = new LocalCoverageGapJournal(root);
  const bridge = new OptInCoverageGapBridge(lifecycle, journal, authority);
  assert.throws(() => bridge.enable(), /explicit arm/);
  await assert.rejects(bridge.arm('00000000-0000-4000-8000-000000000000'), /denied/);
  await assert.rejects(bridge.flush(), /not armed/);
  assert.equal((await journal.replay()).records.length, 0);
});

test('durable bridge writes with owner-granted epoch but restart rejects stale epoch', async () => {
  const root = await folder(),
    authority = new DurableGapAuthority(root);
  const epoch = await authority.grant();
  const journal = new LocalCoverageGapJournal(root);
  const lifecycle = new SyntheticTabLifecycle();
  const bridge = new OptInCoverageGapBridge(lifecycle, journal, authority);
  await bridge.arm(epoch);
  lifecycle.navigate('tab1', url('abc'), at);
  lifecycle.notVisible('tab1', at);
  assert.deepEqual(await bridge.flush(), { persisted: 1, pending: 0 });
  await new DurableGapAuthority(root).revoke();
  const restarted = new OptInCoverageGapBridge(
    new SyntheticTabLifecycle(),
    new LocalCoverageGapJournal(root),
    new DurableGapAuthority(root),
  );
  await assert.rejects(restarted.arm(epoch), /denied/);
  lifecycle.close('tab1', at);
  await assert.rejects(bridge.flush(), /denied/);
  assert.equal((await journal.replay()).records.length, 1);
});

test('durable exclusion survives restart and invalidates armed bridge', async () => {
  const root = await folder(),
    authority = new DurableGapAuthority(root);
  const epoch = await authority.grant();
  const lifecycle = new SyntheticTabLifecycle();
  const journal = new LocalCoverageGapJournal(root);
  const bridge = new OptInCoverageGapBridge(lifecycle, journal, authority);
  await bridge.arm(epoch);
  lifecycle.navigate('tab1', url('abc'), at);
  lifecycle.notVisible('tab1', at);
  await bridge.excludeConversation('abc');
  assert.equal((await journal.replay()).records.length, 0);
  const newer = await new DurableGapAuthority(root).grant();
  const restarted = new OptInCoverageGapBridge(
    new SyntheticTabLifecycle(),
    new LocalCoverageGapJournal(root),
    new DurableGapAuthority(root),
  );
  await restarted.arm(newer);
  const state = await authority.snapshot();
  assert.ok(state.excluded.includes('abc'));
  assert.equal(await authority.withAuthorizedWrite(newer, 'xyz', async () => 7), 7);
  await assert.rejects(
    authority.withAuthorizedWrite(newer, 'abc', async () => 8),
    /denied/,
  );
});

test('competing bridges cannot append after durable revocation completes', async () => {
  const root = await folder(),
    authority = new DurableGapAuthority(root);
  const epoch = await authority.grant();
  const journal = new LocalCoverageGapJournal(root);
  const aLife = new SyntheticTabLifecycle(),
    bLife = new SyntheticTabLifecycle();
  const a = new OptInCoverageGapBridge(aLife, journal, authority);
  const b = new OptInCoverageGapBridge(
    bLife,
    new LocalCoverageGapJournal(root),
    new DurableGapAuthority(root),
  );
  await a.arm(epoch);
  await b.arm(epoch);
  aLife.navigate('one', url('abc'), at);
  aLife.notVisible('one', at);
  bLife.navigate('two', url('def'), at);
  bLife.notVisible('two', at);
  await a.flush();
  await a.disable();
  await assert.rejects(b.flush(), /denied/);
  assert.equal((await journal.replay()).records.length, 1);
});
