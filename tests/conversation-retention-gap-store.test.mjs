// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-gap-store (OpenAI / GPT-6; self-reported)
import nodeTest from 'node:test';

// A Windows feature: permissions, DPAPI, named pipes and NT paths.
const test = process.platform === 'win32' ? nodeTest : nodeTest.skip;
import assert from 'node:assert/strict';
import { mkdtemp, appendFile, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { LocalCoverageGapJournal } from '../dist/conversation-retention-gap-store.js';

const root = () => mkdtemp(join(tmpdir(), 'mterm-gapstore-'));
const gap = (reason = 'tab_closed') => ({
  eventId: randomUUID(),
  tabId: 'tab1',
  conversationId: 'abc-123',
  reason,
  observedAt: '2026-11-16T18:30:00.000Z',
});
const path = (folder) => join(folder, 'coverage-gaps', 'gaps.v2.jsonl');

test('append-only sanitized records replay with ordered hash chain after restart', async () => {
  const folder = await root(),
    first = new LocalCoverageGapJournal(folder);
  const a = await first.append(gap());
  const b = await first.append(gap('navigation'));
  assert.equal(a.sequence, 1);
  assert.equal(b.sequence, 2);
  assert.equal(b.previousDigest, a.digest);
  const replay = await new LocalCoverageGapJournal(folder).replay();
  assert.equal(replay.records.length, 2);
  assert.equal(replay.repairedTail, false);
  assert.deepEqual(replay.records[0], a);
  assert.ok(!(await readFile(path(folder), 'utf8')).includes('message text'));
});

test('incomplete last frame is truncated and next record safely appends', async () => {
  const folder = await root(),
    store = new LocalCoverageGapJournal(folder);
  await store.append(gap());
  await appendFile(path(folder), '{"partial":');
  const result = await store.replay();
  assert.equal(result.repairedTail, true);
  assert.equal(result.records.length, 1);
  assert.equal((await store.append(gap('not_visible'))).sequence, 2);
});

test('tampered complete frame refuses replay and append without rewriting', async () => {
  const folder = await root(),
    store = new LocalCoverageGapJournal(folder);
  await store.append(gap());
  const original = await readFile(path(folder), 'utf8');
  const tampered = original.replace('tab_closed', 'navigation');
  await writeFile(path(folder), tampered);
  await assert.rejects(store.replay(), /integrity/i);
  await assert.rejects(store.append(gap()), /integrity/i);
  assert.equal(await readFile(path(folder), 'utf8'), tampered);
});

test('sensitive unexpected fields and unsafe identities never reach disk', async () => {
  const folder = await root(),
    store = new LocalCoverageGapJournal(folder);
  for (const invalid of [
    { ...gap(), content: 'private message' },
    { ...gap(), url: 'https://chatgpt.com/c/abc-123' },
    { ...gap(), tabId: '../escape' },
    { ...gap(), reason: 'untrusted' },
    { ...gap(), observedAt: 'invalid' },
  ])
    await assert.rejects(store.append(invalid));
  const result = await store.replay();
  assert.equal(result.records.length, 0);
});

test('bounded journal refuses oversized existing file before mutation', async () => {
  const folder = await root(),
    store = new LocalCoverageGapJournal(folder);
  await store.append(gap());
  await appendFile(path(folder), 'x'.repeat(2 * 1024 * 1024));
  await assert.rejects(store.append(gap()), /oversized/i);
});

test('event ID retry after simulated append-before-ack crash is idempotent', async () => {
  const folder = await root();
  const original = gap();
  const first = await new LocalCoverageGapJournal(folder).append(original);
  const retried = await new LocalCoverageGapJournal(folder).append(original);
  assert.deepEqual(retried, first);
  assert.equal((await new LocalCoverageGapJournal(folder).replay()).records.length, 1);
  await assert.rejects(
    new LocalCoverageGapJournal(folder).append({ ...original, reason: 'navigation' }),
    /Conflicting coverage event identity/,
  );
});
