// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-metadata (OpenAI / GPT-6; self-reported)
import assert from 'node:assert/strict';
import nodeTest from 'node:test';

// A Windows feature: permissions, DPAPI, named pipes and NT paths.
const test = process.platform === 'win32' ? nodeTest : nodeTest.skip;
import { mkdtemp, readFile, readdir, appendFile, writeFile, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  validateConversationEnvelope,
  recordLocalConversationObservation,
} from '../dist/conversation-retention-recorder.js';

const data = (overrides = {}) => ({
  conversationId: 'conversation-metadata-1',
  title: 'Sample 60 Task Sprint',
  project: 'Sample',
  url: 'https://chatgpt.com/c/conversation-metadata-1',
  attachments: [{ id: 'file-01', name: 'report.zip', kind: 'reference' }],
  observedAt: '2026-11-16T12:00:00.000Z',
  ...overrides,
});
const obs = () => ({
  conversationId: 'conversation-metadata-1',
  messageId: 'message-one',
  source: 'chatgpt-web',
  role: 'user',
  content: 'Continue working',
  status: 'final',
  observedAt: '2026-11-16T12:00:00.000Z',
});
test('valid metadata is normalized without fetching attachments', () => {
  const parsed = validateConversationEnvelope(data());
  assert.equal(parsed.schemaVersion, 1);
  assert.equal(parsed.url, 'https://chatgpt.com/c/conversation-metadata-1');
  assert.deepEqual(parsed.attachments, [{ id: 'file-01', name: 'report.zip', kind: 'reference' }]);
});
test('recorder writes local metadata and message without network access', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'mterm-metadata-')));
  const saved = await recordLocalConversationObservation(root, data(), obs());
  assert.equal(saved.outcome, 'appended');
  const files = await readdir(join(saved.path, '..'));
  assert.deepEqual(files.sort(), ['events.v1.jsonl', 'metadata.v1.json']);
  const metadata = JSON.parse(await readFile(join(saved.path, '..', 'metadata.v1.json'), 'utf8'));
  assert.equal(metadata.project, 'Sample');
  assert.equal(metadata.title, 'Sample 60 Task Sprint');
});
test('duplicate metadata and message are idempotent', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'mterm-metadata-')));
  const first = await recordLocalConversationObservation(root, data(), obs());
  const second = await recordLocalConversationObservation(root, data(), obs());
  assert.equal(first.outcome, 'appended');
  assert.equal(second.outcome, 'duplicate');
});
test('tampered initial metadata refuses silent replacement', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'mterm-metadata-')));
  const saved = await recordLocalConversationObservation(root, data(), obs());
  await writeFile(join(saved.path, '..', 'metadata.v1.json'), '{"tampered":true}\n');
  await assert.rejects(recordLocalConversationObservation(root, data({ project: 'Another project' }), obs()));
});
test('URL, ids and attachment paths are strictly bounded', () => {
  for (const url of [
    'https://evil.example/c/id',
    'http://chatgpt.com/c/id',
    'https://chatgpt.com.evil.example/c/id',
    'https://chatgpt.com/c/../other',
  ]) {
    assert.throws(() => validateConversationEnvelope(data({ url })));
  }
  assert.throws(() =>
    validateConversationEnvelope(data({ attachments: [{ id: 'bad/path', name: 'a', kind: 'reference' }] })),
  );
  assert.throws(() =>
    validateConversationEnvelope(data({ attachments: [{ id: 'ok', name: '../secret', kind: 'reference' }] })),
  );
});
test('mismatched observation identity never creates metadata', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'mterm-metadata-')));
  await assert.rejects(
    recordLocalConversationObservation(root, data(), { ...obs(), conversationId: 'other' }),
  );
  assert.deepEqual(await readdir(root), []);
});

test('title and project updates append historical metadata revisions in one stable folder', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'mterm-metadata-')));
  const first = await recordLocalConversationObservation(root, data(), obs());
  const next = await recordLocalConversationObservation(
    root,
    data({ title: 'Sample Sprint Updated', project: 'Engineering' }),
    obs(),
  );
  assert.equal(next.path, first.path);
  const { replayConversationMetadata } = await import('../dist/conversation-retention-recorder.js');
  const history = await replayConversationMetadata(root, data().conversationId);
  assert.deepEqual(
    history.revisions.map((r) => [r.revision, r.title, r.project]),
    [
      [1, 'Sample 60 Task Sprint', 'Sample'],
      [2, 'Sample Sprint Updated', 'Engineering'],
    ],
  );
});
test('new attachment reference appends revision but a duplicate does not', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'mterm-metadata-')));
  await recordLocalConversationObservation(root, data(), obs());
  const changed = data({
    attachments: [...data().attachments, { id: 'file-02', name: 'screenshot.png', kind: 'reference' }],
  });
  await recordLocalConversationObservation(root, changed, obs());
  await recordLocalConversationObservation(root, changed, obs());
  const { replayConversationMetadata } = await import('../dist/conversation-retention-recorder.js');
  const replay = await replayConversationMetadata(root, data().conversationId);
  assert.equal(replay.revisions.length, 2);
  assert.equal(replay.revisions[1].attachments.length, 2);
});
test('complete metadata journal corruption refuses further changes', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'mterm-metadata-')));
  const first = await recordLocalConversationObservation(root, data(), obs());
  await appendFile(join(first.path, '..', 'metadata-revisions.v1.jsonl'), '{"bad":true}\n');
  await assert.rejects(
    recordLocalConversationObservation(root, data({ title: 'Altered' }), obs()),
    /metadata|revision|journal|conversation id/i,
  );
});

test('incomplete final metadata frame is discarded before a subsequent revision', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'mterm-metadata-')));
  const first = await recordLocalConversationObservation(root, data(), obs());
  await recordLocalConversationObservation(root, data({ title: 'Second name' }), obs());
  const journal = join(first.path, '..', 'metadata-revisions.v1.jsonl');
  await appendFile(journal, '{"revision":');
  await recordLocalConversationObservation(root, data({ title: 'Third name' }), obs());
  const { replayConversationMetadata } = await import('../dist/conversation-retention-recorder.js');
  const history = await replayConversationMetadata(root, data().conversationId);
  assert.deepEqual(
    history.revisions.map((r) => r.title),
    ['Sample 60 Task Sprint', 'Second name', 'Third name'],
  );
  assert.equal((await readFile(journal, 'utf8')).trimEnd().split('\n').length, 2);
});
