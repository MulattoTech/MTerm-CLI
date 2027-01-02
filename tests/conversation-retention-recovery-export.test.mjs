// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-recovery-export (OpenAI / GPT-6; self-reported)
import nodeTest from 'node:test';

// A Windows feature: permissions, DPAPI, named pipes and NT paths.
const test = process.platform === 'win32' ? nodeTest : nodeTest.skip;
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, symlink, writeFile, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { recordLocalConversationObservation } from '../dist/conversation-retention-recorder.js';
import { exportLocalRecoveryPacket } from '../dist/conversation-retention-recovery-export.js';

const id = 'synthetic-export-52';
async function fixture() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'mterm-export-')));
  const archiveRoot = join(root, 'archive');
  const exportDirectory = join(root, 'exports');
  await mkdir(archiveRoot);
  await mkdir(exportDirectory);
  await recordLocalConversationObservation(
    archiveRoot,
    {
      conversationId: id,
      title: 'Synthetic',
      project: 'Sample',
      url: 'https://chatgpt.com/c/' + id,
      attachments: [],
      observedAt: '2026-11-16T12:00:00.000Z',
    },
    {
      conversationId: id,
      messageId: 'user-1',
      source: 'chatgpt-web',
      role: 'user',
      content: 'Synthetic recovery export',
      status: 'final',
      observedAt: '2026-11-16T12:00:00.000Z',
    },
  );
  return { root, archiveRoot, exportDirectory, conversationId: id, explicitOwnerRequest: true };
}
test('explicit export atomically publishes versioned validated packet', async () => {
  const request = await fixture();
  const result = await exportLocalRecoveryPacket(request);
  const bytes = await readFile(result.path);
  assert.match(result.path, /recovery\.v1\.json$/);
  assert.equal(result.bytes, bytes.length);
  assert.equal(result.sha256, createHash('sha256').update(bytes).digest('hex'));
  const packet = JSON.parse(bytes.toString('utf8'));
  assert.equal(packet.captureComplete, false);
  assert.equal(packet.messages[0].content, 'Synthetic recovery export');
  assert.deepEqual(await readdir(request.exportDirectory), [result.path.split(/[\\/]/).at(-1)]);
});
test('second export refuses overwrite and preserves original bytes', async () => {
  const request = await fixture();
  const first = await exportLocalRecoveryPacket(request);
  const before = await readFile(first.path);
  await assert.rejects(exportLocalRecoveryPacket(request), /exist|EEXIST/i);
  assert.deepEqual(await readFile(first.path), before);
  assert.equal((await readdir(request.exportDirectory)).length, 1);
});
test('exports require explicit request and absolute existing directory', async () => {
  const request = await fixture();
  await assert.rejects(exportLocalRecoveryPacket({ ...request, explicitOwnerRequest: false }), /explicit/i);
  await assert.rejects(exportLocalRecoveryPacket({ ...request, exportDirectory: 'relative' }), /absolute/i);
  await assert.rejects(
    exportLocalRecoveryPacket({ ...request, exportDirectory: join(request.root, 'missing') }),
    /ENOENT/i,
  );
  assert.deepEqual(await readdir(request.exportDirectory), []);
});
test('linked export directory is refused', async (t) => {
  const request = await fixture();
  const linkPath = join(request.root, 'linked');
  try {
    await symlink(request.exportDirectory, linkPath, 'junction');
  } catch (error) {
    if (error.code === 'EPERM' || error.code === 'EACCES') return t.skip('Host does not allow symlinks');
    throw error;
  }
  await assert.rejects(
    exportLocalRecoveryPacket({ ...request, exportDirectory: linkPath }),
    /link|redirect/i,
  );
  assert.deepEqual(await readdir(request.exportDirectory), []);
});
test('oversize synthetic recovery cannot publish output', async () => {
  const request = await fixture();
  for (let index = 0; index < 12; index++) {
    await recordLocalConversationObservation(
      request.archiveRoot,
      {
        conversationId: id,
        title: 'Synthetic',
        project: 'Sample',
        url: 'https://chatgpt.com/c/' + id,
        attachments: [],
        observedAt: '2026-11-16T12:00:00.000Z',
      },
      {
        conversationId: id,
        messageId: 'user-large-' + index,
        source: 'chatgpt-web',
        role: 'user',
        content: 'x'.repeat(30000),
        status: 'final',
        observedAt: '2026-11-16T12:01:00.000Z',
      },
    );
  }
  await assert.rejects(exportLocalRecoveryPacket(request), /size|limit/i);
  assert.deepEqual(await readdir(request.exportDirectory), []);
});
