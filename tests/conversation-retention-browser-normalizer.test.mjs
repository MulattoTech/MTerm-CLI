// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-browser-normalizer (OpenAI / GPT-6; self-reported)
import assert from 'node:assert/strict';
import nodeTest from 'node:test';

// A Windows feature: permissions, DPAPI, named pipes and NT paths.
const test = process.platform === 'win32' ? nodeTest : nodeTest.skip;
import { normalizeVisibleConversationSnapshot } from '../dist/conversation-retention-browser-normalizer.js';
import { appendConversationObservation } from '../dist/conversation-retention.js';

const snapshot = () => ({
  url: 'https://chatgpt.com/c/abc-123',
  conversationId: 'abc-123',
  title: 'Synthetic sprint',
  project: null,
  observedAt: '2026-11-16T17:00:00.000Z',
  messages: [
    { id: 'user-1', role: 'user', text: 'hello', streaming: false, visible: true },
    { id: 'assistant-1', role: 'assistant', text: 'working', streaming: true, visible: true },
  ],
});

test('normalizes only visible messages into canonical identities and provenance', () => {
  const result = normalizeVisibleConversationSnapshot(snapshot());
  assert.equal(result.provenance, 'visible-dom-snapshot/v1');
  assert.equal(result.envelope.conversationId, 'abc-123');
  assert.deepEqual(result.envelope.attachments, []);
  assert.deepEqual(
    result.observations.map((entry) => [entry.messageId, entry.role, entry.status]),
    [
      ['user-1', 'user', 'final'],
      ['assistant-1', 'assistant', 'streaming'],
    ],
  );
});

test('streaming snapshots yield deterministic revisions and exact duplicates', () => {
  const first = normalizeVisibleConversationSnapshot(snapshot()).observations[1];
  const initial = appendConversationObservation([], first);
  const same = appendConversationObservation(initial.records, first);
  assert.equal(same.outcome, 'duplicate');
  const newer = snapshot();
  newer.messages[1].text = 'working complete';
  newer.messages[1].streaming = false;
  const final = appendConversationObservation(
    same.records,
    normalizeVisibleConversationSnapshot(newer).observations[1],
  );
  assert.equal(final.outcome, 'appended');
  assert.equal(final.event.revision, 2);
  assert.equal(final.event.status, 'final');
});

test('identical DOM duplicate IDs coalesce; contradictory ones are rejected', () => {
  const same = snapshot();
  same.messages.push({ ...same.messages[0] });
  assert.equal(normalizeVisibleConversationSnapshot(same).observations.length, 2);
  same.messages[2].text = 'different';
  assert.throws(() => normalizeVisibleConversationSnapshot(same), /Conflicting duplicate/);
});

test('hidden or broader browser data is denied without serialization', () => {
  const variants = [
    (x) => {
      x.messages[0].visible = false;
    },
    (x) => {
      x.messages[0].innerHTML = '<script>unsafe()</script>';
    },
    (x) => {
      x.cookie = 'session-sensitive';
    },
    (x) => {
      x.messages[0].value = 'private unsent prompt';
    },
    (x) => {
      x.messages[0].streaming = true;
    },
    (x) => {
      x.messages[0].role = 'system';
    },
    (x) => {
      x.messages[0].text = 'x'.repeat(1_048_577);
    },
    (x) => {
      x.messages[0].id = '../unsafe';
    },
    (x) => {
      x.url = 'https://evil.example/c/abc-123';
    },
  ];
  for (const change of variants) {
    const value = snapshot();
    change(value);
    assert.throws(() => normalizeVisibleConversationSnapshot(value));
  }
});

test('message order is preserved, with no attachment harvesting', () => {
  const value = snapshot();
  value.messages.reverse();
  const result = normalizeVisibleConversationSnapshot(value);
  assert.equal(result.observations[0].messageId, 'assistant-1');
  assert.equal(result.observations[1].messageId, 'user-1');
  assert.equal(result.envelope.attachments.length, 0);
});
