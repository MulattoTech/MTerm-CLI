// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-store (OpenAI / GPT-6; self-reported)
import assert from 'node:assert/strict';
import { mkdtemp, open, readFile, writeFile, appendFile, readdir, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import nodeTest from 'node:test';

// A Windows feature: permissions, DPAPI, named pipes and NT paths.
const test = process.platform === 'win32' ? nodeTest : nodeTest.skip;
import {
  appendStoredObservation,
  replayStoredConversation,
  withJournalLock,
} from '../dist/conversation-retention-store.js';

const obs = (overrides = {}) => ({
  conversationId: 'conversation-store-1',
  messageId: 'message-1',
  source: 'chatgpt-web',
  role: 'assistant',
  content: 'Draft',
  status: 'streaming',
  observedAt: '2026-11-16T12:00:00.000Z',
  ...overrides,
});
async function fixture() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'mterm-retention-')));
  return { root, title: 'My Test / Chat', conversationId: 'conversation-store-1' };
}
test('persist and replay stable immutable revisions across restarts', async () => {
  const target = await fixture();
  const one = await appendStoredObservation(target, obs());
  const two = await appendStoredObservation(
    target,
    obs({ content: 'Draft complete', status: 'final', observedAt: '2026-11-16T12:00:01.000Z' }),
  );
  assert.equal(one.outcome, 'appended');
  assert.equal(two.outcome, 'appended');
  const replay = await replayStoredConversation(target);
  assert.deepEqual(
    replay.records.map((r) => [r.revision, r.content, r.status]),
    [
      [1, 'Draft', 'streaming'],
      [2, 'Draft complete', 'final'],
    ],
  );
  assert.equal(replay.repairedTail, false);
});
test('duplicate and stale observations remain idempotent after a restart', async () => {
  const target = await fixture();
  await appendStoredObservation(target, obs({ status: 'final' }));
  const duplicate = await appendStoredObservation(
    target,
    obs({ status: 'final', observedAt: '2026-11-16T12:00:03.000Z' }),
  );
  const stale = await appendStoredObservation(target, obs({ content: 'old stream' }));
  assert.equal(duplicate.outcome, 'duplicate');
  assert.equal(stale.outcome, 'stale');
  assert.equal((await replayStoredConversation(target)).records.length, 1);
});
test('truncated terminal JSONL frame is repaired before next durable append', async () => {
  const target = await fixture();
  const first = await appendStoredObservation(target, obs());
  await appendFile(first.path, '{"schemaVersion":1,"partial":');
  const replay = await replayStoredConversation(target);
  assert.equal(replay.repairedTail, true);
  assert.equal(replay.records.length, 1);
  await appendStoredObservation(target, obs({ content: 'second', observedAt: '2026-11-16T12:00:02.000Z' }));
  const text = await readFile(first.path, 'utf8');
  assert.equal(text.trimEnd().split('\n').length, 2);
});
test('complete corrupt frame fails closed without rewriting history', async () => {
  const target = await fixture();
  const first = await appendStoredObservation(target, obs());
  await appendFile(first.path, '{"schemaVersion":1,"bad":true}\n');
  await assert.rejects(replayStoredConversation(target));
  assert.equal((await readFile(first.path, 'utf8')).split('\n').length, 3);
});
test('tampered checksum or revision is rejected during replay', async () => {
  const target = await fixture();
  const first = await appendStoredObservation(target, obs());
  const original = await readFile(first.path, 'utf8');
  await writeFile(first.path, original.replace('"revision":1', '"revision":8'));
  await assert.rejects(replayStoredConversation(target));
});
test('no network access, names stay beneath given root, invalid ids fail', async () => {
  const target = await fixture();
  const result = await appendStoredObservation(target, obs());
  assert.ok(result.path.startsWith(target.root));
  assert.ok(!result.path.includes('My Test / Chat'));
  await assert.rejects(appendStoredObservation({ ...target, conversationId: '../escape' }, obs()));
  assert.equal((await readdir(target.root)).length, 1);
});

test('concurrent callers serialize revisions without lost writes', async () => {
  const target = await fixture();
  await Promise.all(
    Array.from({ length: 8 }, (_, i) =>
      appendStoredObservation(
        target,
        obs({
          content: 'chunk-' + i,
          observedAt: new Date(Date.UTC(2026, 10, 16, 12, 0, i)).toISOString(),
        }),
      ),
    ),
  );
  const replay = await replayStoredConversation(target);
  assert.deepEqual(
    replay.records.map((r) => r.revision),
    [1, 2, 3, 4, 5, 6, 7, 8],
  );
});
test(
  'injected transient Windows EPERM retries without stealing the lock',
  { skip: process.platform !== 'win32' },
  async () => {
    const directory = await realpath(await mkdtemp(join(tmpdir(), 'mterm-retention-lock-')));
    let attempts = 0;
    const injectedOpen = async (...args) => {
      attempts += 1;
      if (attempts <= 2) throw Object.assign(new Error('transient create denial'), { code: 'EPERM' });
      return open(...args);
    };
    assert.equal(await withJournalLock(directory, async () => 'completed', injectedOpen), 'completed');
    assert.equal(attempts, 3);
    assert.deepEqual(await readdir(directory), []);
  },
);

test(
  'injected persistent Windows EPERM fails within the lock deadline',
  { skip: process.platform !== 'win32' },
  async () => {
    const directory = await realpath(await mkdtemp(join(tmpdir(), 'mterm-retention-lock-')));
    let called = false;
    const start = Date.now();
    const deniedOpen = async () => {
      throw Object.assign(new Error('persistent create denial'), { code: 'EPERM' });
    };
    await assert.rejects(
      withJournalLock(
        directory,
        async () => {
          called = true;
        },
        deniedOpen,
      ),
      /lock busy or abandoned/i,
    );
    assert.equal(called, false);
    assert.ok(Date.now() - start < 2500);
    assert.deepEqual(await readdir(directory), []);
  },
);

test('injected EACCES fails immediately without running action', async () => {
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'mterm-retention-lock-')));
  let called = false;
  const deniedOpen = async () => {
    throw Object.assign(new Error('access denied'), { code: 'EACCES' });
  };
  await assert.rejects(
    withJournalLock(
      directory,
      async () => {
        called = true;
      },
      deniedOpen,
    ),
    { code: 'EACCES' },
  );
  assert.equal(called, false);
  assert.deepEqual(await readdir(directory), []);
});

test('an abandoned lock refuses writes and is never silently stolen', async () => {
  const target = await fixture();
  const first = await appendStoredObservation(target, obs());
  const lockPath = join(first.path, '..', 'events.v1.lock');
  await writeFile(lockPath, JSON.stringify({ owner: 'old', startedAt: '2000-01-01T00:00:00.000Z' }));
  await assert.rejects(appendStoredObservation(target, obs({ content: 'new' })), /lock/i);
  assert.equal((await readFile(lockPath, 'utf8')).includes('old'), true);
  await assert.rejects(replayStoredConversation(target), /lock/i);
});
test('invalid write releases its lock so the next valid write can progress', async () => {
  const target = await fixture();
  await assert.rejects(appendStoredObservation(target, obs({ messageId: '../bad' })));
  const one = await appendStoredObservation(target, obs());
  assert.equal(one.records.length, 1);
  assert.deepEqual((await readdir(join(one.path, '..'))).sort(), ['events.v1.jsonl']);
});
test('complete JSONL corruption refuses append under exclusive lock', async () => {
  const target = await fixture();
  const first = await appendStoredObservation(target, obs());
  await appendFile(first.path, '{"oops":true}\n');
  await assert.rejects(appendStoredObservation(target, obs({ content: 'new' })));
  const files = await readdir(join(first.path, '..'));
  assert.deepEqual(files, ['events.v1.jsonl']);
});

test('two independent Node processes serialize writes through the same lock', async () => {
  const { execFile } = await import('node:child_process');
  const { promisify } = await import('node:util');
  const run = promisify(execFile);
  const target = await fixture();
  const moduleUrl = new URL('../dist/conversation-retention-store.js', import.meta.url).href;
  const child = `const {appendStoredObservation}=await import(process.argv[1]); const target=JSON.parse(process.argv[2]); for(let i=0;i<4;i++){await appendStoredObservation(target,{conversationId:target.conversationId,messageId:'message-1',source:'chatgpt-web',role:'assistant',content:process.argv[3]+'-'+i,status:'streaming',observedAt:new Date(Date.UTC(2026,10,16,12,1,i)).toISOString()});}`;
  await Promise.all(
    ['A', 'B'].map((tag) =>
      run(process.execPath, ['--input-type=module', '-e', child, moduleUrl, JSON.stringify(target), tag], {
        timeout: 15000,
      }),
    ),
  );
  const replay = await replayStoredConversation(target);
  assert.deepEqual(
    replay.records.map((r) => r.revision),
    [1, 2, 3, 4, 5, 6, 7, 8],
  );
});
