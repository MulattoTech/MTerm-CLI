// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-recovery-packet (OpenAI / GPT-6; self-reported)
import nodeTest from 'node:test';

// A Windows feature: permissions, DPAPI, named pipes and NT paths.
const test = process.platform === 'win32' ? nodeTest : nodeTest.skip;
import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { recordLocalConversationObservation } from '../dist/conversation-retention-recorder.js';
import { buildLocalRecoveryPacket } from '../dist/conversation-retention-recovery-packet.js';

const root = () => mkdtemp(join(tmpdir(), 'mterm-recovery-packet-'));
const id = 'conversation-synthetic-51';
const envelope = () => ({
  conversationId: id,
  title: 'Sample Synthetic Sprint',
  project: 'Sample',
  url: 'https://chatgpt.com/c/' + id,
  attachments: [{ id: 'file-1', name: 'evidence.zip', kind: 'reference' }],
  observedAt: '2026-11-16T12:00:00.000Z',
});
const observation = (messageId, content, status = 'final', observedAt = '2026-11-16T12:00:00.000Z') => ({
  conversationId: id,
  messageId,
  source: 'chatgpt-web',
  role: messageId.startsWith('assistant') ? 'assistant' : 'user',
  content,
  status,
  observedAt,
});
test('synthetic observation to journal to recovery packet preserves final revisions', async () => {
  const folder = await root();
  await recordLocalConversationObservation(
    folder,
    envelope(),
    observation('user-1', 'Investigate issue 293'),
  );
  await recordLocalConversationObservation(
    folder,
    envelope(),
    observation('assistant-1', 'Investigating', 'streaming'),
  );
  await recordLocalConversationObservation(
    folder,
    envelope(),
    observation('assistant-1', 'Found a reproducible fixture', 'final', '2026-11-16T12:01:00.000Z'),
  );
  const packet = await buildLocalRecoveryPacket(folder, id);
  assert.equal(packet.schemaVersion, 1);
  assert.equal(packet.captureComplete, false);
  assert.equal(packet.integrity, 'local-journal-replayed');
  assert.equal(packet.conversation.title, 'Sample Synthetic Sprint');
  assert.equal(packet.conversation.project, 'Sample');
  assert.deepEqual(
    packet.messages.map((message) => [message.messageId, message.content]),
    [
      ['user-1', 'Investigate issue 293'],
      ['assistant-1', 'Found a reproducible fixture'],
    ],
  );
  assert.equal(packet.conversation.attachments[0].kind, 'reference');
});
test('duplicate observations do not alter deterministic packet content', async () => {
  const folder = await root(),
    item = observation('user-1', 'Synthetic only');
  await recordLocalConversationObservation(folder, envelope(), item);
  const before = await buildLocalRecoveryPacket(folder, id);
  await recordLocalConversationObservation(folder, envelope(), item);
  const after = await buildLocalRecoveryPacket(folder, id);
  assert.deepEqual(after, before);
});
test('tampered complete journal cannot be exported as trusted recovery', async () => {
  const folder = await root();
  const saved = await recordLocalConversationObservation(
    folder,
    envelope(),
    observation('user-1', 'Synthetic only'),
  );
  await writeFile(saved.path, '{"tampered":true}\n');
  await assert.rejects(buildLocalRecoveryPacket(folder, id), /journal|integrity|conversation/i);
});
test('missing history fails closed without invented continuation', async () => {
  const folder = await root();
  await assert.rejects(buildLocalRecoveryPacket(folder, id), /missing|empty|metadata|conversation/i);
});
