// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-browser-adapter (OpenAI / GPT-6; self-reported)
import nodeTest from 'node:test';

// A Windows feature: permissions, DPAPI, named pipes and NT paths.
const test = process.platform === 'win32' ? nodeTest : nodeTest.skip;
import assert from 'node:assert/strict';
import { OptInBrowserObserver } from '../dist/conversation-retention-browser-adapter.js';

const dom = () => ({
  url: 'https://chatgpt.com/c/abc-123',
  conversationId: 'abc-123',
  title: 'Synthetic sprint',
  project: null,
  observedAt: '2026-11-16T18:00:00.000Z',
  nodes: [
    { tag: 'article', stableId: 'user-1', role: 'user', text: 'hello', streaming: false, hidden: false },
    {
      tag: 'article',
      stableId: 'assistant-1',
      role: 'assistant',
      text: 'work',
      streaming: true,
      hidden: false,
    },
  ],
});

test('disabled default never invokes DOM reader; disabled again immediately stops reading', () => {
  const observer = new OptInBrowserObserver();
  let reads = 0;
  const read = () => {
    reads++;
    return dom();
  };
  assert.equal(observer.capture('abc-123', read).outcome, 'disabled');
  assert.equal(reads, 0);
  observer.enable();
  assert.equal(observer.capture('abc-123', read).appended.length, 2);
  observer.disable();
  assert.equal(observer.capture('abc-123', read).outcome, 'disabled');
  assert.equal(reads, 1);
  observer.enable();
  assert.equal(observer.capture('abc-123', read).appended[0].revision, 1);
});

test('per-conversation opt-out prevents reads and forgets prior in-memory revisions', () => {
  const observer = new OptInBrowserObserver();
  observer.enable();
  assert.equal(observer.capture('abc-123', dom).appended.length, 2);
  observer.excludeConversation('abc-123');
  let reads = 0;
  assert.equal(
    observer.capture('abc-123', () => {
      reads++;
      return dom();
    }).outcome,
    'excluded',
  );
  assert.equal(reads, 0);
  observer.allowConversation('abc-123');
  assert.equal(observer.capture('abc-123', dom).appended[0].revision, 1);
});

test('streaming deltas append revisions; unchanged polling deduplicates', () => {
  const observer = new OptInBrowserObserver();
  observer.enable();
  assert.equal(observer.capture('abc-123', dom).appended.length, 2);
  assert.equal(observer.capture('abc-123', dom).appended.length, 0);
  const update = dom();
  update.nodes[1].text = 'work done';
  update.nodes[1].streaming = false;
  const appended = observer.capture('abc-123', () => update).appended;
  assert.equal(appended.length, 1);
  assert.equal(appended[0].revision, 2);
  assert.equal(appended[0].status, 'final');
});

test('hidden articles and form inputs are excluded, while missing visible IDs fail closed', () => {
  const observer = new OptInBrowserObserver();
  observer.enable();
  const sample = dom();
  sample.nodes.push({
    tag: 'article',
    stableId: 'hidden',
    role: 'user',
    text: 'secret',
    hidden: true,
    streaming: false,
  });
  sample.nodes.push({ tag: 'textarea', text: 'unsent message', hidden: false });
  const output = observer.capture('abc-123', () => sample);
  assert.deepEqual(
    output.appended.map((x) => x.messageId),
    ['user-1', 'assistant-1'],
  );
  sample.nodes[0].stableId = undefined;
  assert.throws(() => observer.capture('abc-123', () => sample), /stable identity/);
});

test('disabling during read cancels the snapshot before any retention', () => {
  const observer = new OptInBrowserObserver();
  observer.enable();
  const value = observer.capture('abc-123', () => {
    observer.disable();
    return dom();
  });
  assert.equal(value.outcome, 'disabled');
  observer.enable();
  assert.equal(observer.capture('abc-123', dom).appended[0].revision, 1);
});
