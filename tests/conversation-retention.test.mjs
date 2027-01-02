// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity (OpenAI / GPT-6; self-reported)
import assert from 'node:assert/strict';
import nodeTest from 'node:test';

// A Windows feature: permissions, DPAPI, named pipes and NT paths.
const test = process.platform === 'win32' ? nodeTest : nodeTest.skip;
import {
  appendConversationObservation,
  conversationMessageKey,
  safeArchiveFolderName,
} from '../dist/conversation-retention.js';

const observation = (overrides = {}) => ({
  conversationId: '6afa813a-5ff8-83ea-84a2-26aa968951f0',
  messageId: 'message-0001',
  source: 'chatgpt-web',
  role: 'assistant',
  content: 'Working on task one.',
  status: 'streaming',
  observedAt: '2026-11-16T11:00:00.000Z',
  ...overrides,
});

test('message identity is stable, scoped to conversation, and independent of content', () => {
  const a = conversationMessageKey('conversation-one', 'message-one');
  assert.match(a, /^[a-f0-9]{64}$/);
  assert.equal(a, conversationMessageKey('conversation-one', 'message-one'));
  assert.notEqual(a, conversationMessageKey('conversation-two', 'message-one'));
  assert.notEqual(a, conversationMessageKey('conversation-one', 'message-two'));
});

test('first observation creates immutable revision one with a deterministic digest', () => {
  const result = appendConversationObservation([], observation());
  assert.equal(result.outcome, 'appended');
  assert.equal(result.records.length, 1);
  assert.equal(result.records[0].revision, 1);
  assert.equal(result.records[0].status, 'streaming');
  assert.equal(result.records[0].schemaVersion, 1);
  assert.match(result.records[0].contentSha256, /^[a-f0-9]{64}$/);
});

test('redelivery of the same observation is idempotent', () => {
  const first = appendConversationObservation([], observation());
  const duplicate = appendConversationObservation(
    first.records,
    observation({
      observedAt: '2026-11-16T11:00:01.000Z',
    }),
  );
  assert.equal(duplicate.outcome, 'duplicate');
  assert.deepEqual(duplicate.records, first.records);
});

test('streaming content changes append monotonic revisions', () => {
  const first = appendConversationObservation([], observation());
  const second = appendConversationObservation(
    first.records,
    observation({
      content: 'Working on task one and two.',
      observedAt: '2026-11-16T11:00:02.000Z',
    }),
  );
  assert.equal(second.outcome, 'appended');
  assert.deepEqual(
    second.records.map((r) => r.revision),
    [1, 2],
  );
  assert.notEqual(second.records[0].contentSha256, second.records[1].contentSha256);
  assert.equal(first.records[0].content, 'Working on task one.');
});

test('settling a stream writes a final revision even if text does not change', () => {
  const first = appendConversationObservation([], observation());
  const settled = appendConversationObservation(
    first.records,
    observation({
      status: 'final',
      observedAt: '2026-11-16T11:00:03.000Z',
    }),
  );
  assert.equal(settled.outcome, 'appended');
  assert.equal(settled.records[1].revision, 2);
  assert.equal(settled.records[1].status, 'final');
  const repeat = appendConversationObservation(settled.records, observation({ status: 'final' }));
  assert.equal(repeat.outcome, 'duplicate');
});

test('a late streaming retry cannot turn a final revision backward', () => {
  const done = appendConversationObservation([], observation({ status: 'final' }));
  const late = appendConversationObservation(
    done.records,
    observation({
      status: 'streaming',
      content: 'Old partial text',
      observedAt: '2026-11-16T11:00:04.000Z',
    }),
  );
  assert.equal(late.outcome, 'stale');
  assert.deepEqual(late.records, done.records);
});

test('multiple interleaved message ids each receive their own revision sequence', () => {
  const a = appendConversationObservation([], observation());
  const b = appendConversationObservation(
    a.records,
    observation({
      messageId: 'message-0002',
      role: 'user',
      status: 'final',
      content: 'Continue',
    }),
  );
  const c = appendConversationObservation(b.records, observation({ content: 'Second draft' }));
  assert.deepEqual(
    c.records.map((r) => [r.messageId, r.revision]),
    [
      ['message-0001', 1],
      ['message-0002', 1],
      ['message-0001', 2],
    ],
  );
});

test('invalid ids, timestamps and oversized content fail closed', () => {
  for (const badId of ['', '..', '../outside', 'bad/name', 'bad\\name', 'a\u0000b']) {
    assert.throws(() => appendConversationObservation([], observation({ messageId: badId })));
  }
  assert.throws(() => appendConversationObservation([], observation({ observedAt: 'yesterday' })));
  assert.throws(() => appendConversationObservation([], observation({ content: 'a'.repeat(1_048_577) })));
});

test('archive folder names are safe, bounded, deterministic and collision resistant', () => {
  const path = safeArchiveFolderName('CON\\.. /<> : ?*NUL.  ', 'conversation-0001');
  assert.match(path, /^[a-z0-9][a-z0-9-]*-[a-f0-9]{12}$/);
  assert.ok(path.length <= 90);
  assert.doesNotMatch(path, /[\\/:*?"<>|. ]/);
  assert.equal(path, safeArchiveFolderName('CON\\.. /<> : ?*NUL.  ', 'conversation-0001'));
  assert.notEqual(path, safeArchiveFolderName('CON\\.. /<> : ?*NUL.  ', 'conversation-0002'));
  assert.match(safeArchiveFolderName('CON', 'id-1'), /^conversation-[a-f0-9]{12}$/);
});
