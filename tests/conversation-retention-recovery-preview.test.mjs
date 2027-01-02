// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-recovery-preview (OpenAI / GPT-6; self-reported)
import nodeTest from 'node:test';

// A Windows feature: permissions, DPAPI, named pipes and NT paths.
const test = process.platform === 'win32' ? nodeTest : nodeTest.skip;
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, symlink, writeFile, realpath } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { recordLocalConversationObservation } from '../dist/conversation-retention-recorder.js';
import { exportLocalRecoveryPacket } from '../dist/conversation-retention-recovery-export.js';
import { previewLocalRecoveryExport } from '../dist/conversation-retention-recovery-preview.js';

const id = 'synthetic-preview-53';
async function fixture() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'mterm-preview-')));
  const archiveRoot = join(root, 'archive'),
    exportDirectory = join(root, 'exports');
  await mkdir(archiveRoot);
  await mkdir(exportDirectory);
  const envelope = {
    conversationId: id,
    title: 'Synthetic recovery',
    project: 'Sample',
    url: 'https://chatgpt.com/c/' + id,
    attachments: [{ id: 'file-1', name: 'fixture.zip', kind: 'reference' }],
    observedAt: '2026-11-16T12:00:00.000Z',
  };
  for (const [messageId, role, content, status] of [
    ['user-1', 'user', 'Synthetic question', 'final'],
    ['assistant-1', 'assistant', 'Synthetic incomplete response', 'streaming'],
  ]) {
    await recordLocalConversationObservation(archiveRoot, envelope, {
      conversationId: id,
      messageId,
      source: 'chatgpt-web',
      role,
      content,
      status,
      observedAt: '2026-11-16T12:01:00.000Z',
    });
  }
  const exported = await exportLocalRecoveryPacket({
    archiveRoot,
    conversationId: id,
    exportDirectory,
    explicitOwnerRequest: true,
  });
  return {
    root,
    exportDirectory,
    exported,
    request: { path: exported.path, expectedSha256: exported.sha256, explicitOwnerRequest: true },
  };
}
test('read-only preview reports verified counts without exposing contents', async () => {
  const f = await fixture();
  const before = await readFile(f.exported.path);
  const preview = await previewLocalRecoveryExport(f.request);
  assert.equal(preview.messageCount, 2);
  assert.equal(preview.userMessages, 1);
  assert.equal(preview.assistantMessages, 1);
  assert.equal(preview.unfinishedMessages, 1);
  assert.equal(preview.attachmentReferenceCount, 1);
  assert.equal(preview.captureComplete, false);
  assert.equal(preview.importPerformed, false);
  assert.doesNotMatch(JSON.stringify(preview), /Synthetic question|incomplete response/);
  assert.deepEqual(await readFile(f.exported.path), before);
});
test('requires explicit owner action, absolute file and trusted checksum', async () => {
  const f = await fixture();
  await assert.rejects(
    previewLocalRecoveryExport({ ...f.request, explicitOwnerRequest: false }),
    /explicit/i,
  );
  await assert.rejects(previewLocalRecoveryExport({ ...f.request, path: 'relative.json' }), /absolute/i);
  await assert.rejects(previewLocalRecoveryExport({ ...f.request, expectedSha256: 'bad' }), /sha-256/i);
});
test('tampered metadata fails trusted checksum and cannot preview', async () => {
  const f = await fixture();
  const bytes = await readFile(f.exported.path, 'utf8');
  await writeFile(f.exported.path, bytes.replace('Synthetic recovery', 'Synthetic tampered'));
  await assert.rejects(previewLocalRecoveryExport(f.request), /checksum/i);
});
test('recomputed overall hash cannot hide invalid message digest or identity', async () => {
  const f = await fixture();
  const packet = JSON.parse(await readFile(f.exported.path, 'utf8'));
  packet.messages[0].content = 'Tampered inside checksum';
  await writeFile(f.exported.path, JSON.stringify(packet));
  const bytes = await readFile(f.exported.path);
  await assert.rejects(
    previewLocalRecoveryExport({
      ...f.request,
      expectedSha256: createHash('sha256').update(bytes).digest('hex'),
    }),
    /digest/i,
  );
  packet.messages[0].contentSha256 = createHash('sha256').update(packet.messages[0].content).digest('hex');
  packet.conversation.conversationId = 'different-id';
  await writeFile(f.exported.path, JSON.stringify(packet));
  const edited = await readFile(f.exported.path);
  await assert.rejects(
    previewLocalRecoveryExport({
      ...f.request,
      expectedSha256: createHash('sha256').update(edited).digest('hex'),
    }),
    /identity|metadata|URL/i,
  );
});
test('symlinked selected file fails closed when supported', async (t) => {
  const f = await fixture();
  const linkFile = join(f.exportDirectory, 'linked.recovery.v1.json');
  try {
    await symlink(f.exported.path, linkFile, 'file');
  } catch (error) {
    if (['EPERM', 'EACCES'].includes(error.code)) return t.skip('Host denies file symlinks');
    throw error;
  }
  await assert.rejects(previewLocalRecoveryExport({ ...f.request, path: linkFile }), /unsafe/i);
});
test('junction directory fails closed', async (t) => {
  const f = await fixture();
  const linkedDir = join(f.root, 'linked-folder');
  try {
    await symlink(f.exportDirectory, linkedDir, 'junction');
  } catch (error) {
    if (['EPERM', 'EACCES'].includes(error.code)) return t.skip('Host denies junctions');
    throw error;
  }
  await assert.rejects(
    previewLocalRecoveryExport({
      ...f.request,
      path: join(linkedDir, f.exported.path.split(/[\\/]/).at(-1)),
    }),
    /unsafe|redirect/i,
  );
});
test('oversized selected file refuses read-only preview', async () => {
  const f = await fixture();
  const over = Buffer.alloc(256 * 1024 + 1, 65);
  await writeFile(f.exported.path, over);
  await assert.rejects(
    previewLocalRecoveryExport({
      ...f.request,
      expectedSha256: createHash('sha256').update(over).digest('hex'),
    }),
    /size/i,
  );
});
