// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-recovery-integration (OpenAI / GPT-6; self-reported)
import nodeTest from 'node:test';

// A Windows feature: permissions, DPAPI, named pipes and NT paths.
const test = process.platform === 'win32' ? nodeTest : nodeTest.skip;
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, writeFile, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { recordLocalConversationObservation } from '../dist/conversation-retention-recorder.js';
import { exportLocalRecoveryPacket } from '../dist/conversation-retention-recovery-export.js';
import { previewLocalRecoveryExport } from '../dist/conversation-retention-recovery-preview.js';
import {
  initialRecoveryConsentState,
  transitionRecoveryConsent,
  prepareRecoveryHandoffSelection,
} from '../dist/conversation-retention-recovery-consent.js';
import { buildLocalRecoveryHandoffDraft } from '../dist/conversation-retention-recovery-handoff.js';

const id = 'synthetic-end-to-end-56';
async function setup() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'mterm-recovery-e2e-')));
  const archiveRoot = join(root, 'archive'),
    exportDirectory = join(root, 'exports');
  await mkdir(archiveRoot);
  await mkdir(exportDirectory);
  const envelope = {
    conversationId: id,
    title: 'Synthetic E2E',
    project: 'Sample',
    url: 'https://chatgpt.com/c/' + id,
    attachments: [],
    observedAt: '2026-11-16T12:00:00.000Z',
  };
  for (const [messageId, role, content, status] of [
    ['user-1', 'user', 'Synthetic recovery request', 'final'],
    ['assistant-1', 'assistant', 'Synthetic progress only', 'streaming'],
    ['user-2', 'user', 'Unselected personal-free fixture', 'final'],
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
  const request = { path: exported.path, expectedSha256: exported.sha256, explicitOwnerRequest: true };
  const preview = await previewLocalRecoveryExport(request);
  return { root, exportDirectory, exported, request, preview };
}
function selectAndConsent(preview, selectedMessageIds = ['user-1', 'assistant-1']) {
  let state = transitionRecoveryConsent(initialRecoveryConsentState(), {
    type: 'validated-preview',
    preview,
  });
  state = transitionRecoveryConsent(state, { type: 'select-messages', messageIds: selectedMessageIds });
  state = transitionRecoveryConsent(state, {
    type: 'explicit-owner-consent',
    exportSha256: preview.sha256,
    selectedMessageIds,
  });
  return state;
}
test('synthetic journal → export → preview → consent → handoff without writes', async () => {
  const f = await setup();
  const before = await readFile(f.exported.path);
  const state = selectAndConsent(f.preview);
  const draft = await buildLocalRecoveryHandoffDraft({
    ...f.request,
    ...prepareRecoveryHandoffSelection(state),
  });
  assert.equal(draft.selectedCount, 2);
  assert.equal(draft.availableCount, 3);
  assert.equal(draft.omittedCount, 1);
  assert.equal(draft.captureComplete, false);
  assert.equal(draft.submitted, false);
  assert.equal(draft.clipboardWritten, false);
  assert.match(draft.text, /Synthetic recovery request/);
  assert.doesNotMatch(draft.text, /Unselected personal-free fixture/);
  assert.deepEqual(await readFile(f.exported.path), before);
  assert.equal((await readdir(f.exportDirectory)).length, 1);
});
test('file changes after approval prevent handoff even if previous state is copy-ready', async () => {
  const f = await setup(),
    state = selectAndConsent(f.preview);
  const bytes = await readFile(f.exported.path, 'utf8');
  await writeFile(f.exported.path, bytes.replace('Synthetic progress only', 'Altered progress only'));
  await assert.rejects(
    buildLocalRecoveryHandoffDraft({
      ...f.request,
      ...prepareRecoveryHandoffSelection(state),
    }),
    /checksum/i,
  );
});
test('changed selection invalidates ready request and requires new owner consent', async () => {
  const f = await setup();
  let state = selectAndConsent(f.preview);
  state = transitionRecoveryConsent(state, { type: 'select-messages', messageIds: ['user-2'] });
  assert.throws(() => prepareRecoveryHandoffSelection(state), /copy-ready/i);
  assert.throws(
    () =>
      transitionRecoveryConsent(state, {
        type: 'explicit-owner-consent',
        exportSha256: f.preview.sha256,
        selectedMessageIds: ['user-1', 'assistant-1'],
      }),
    /fresh/i,
  );
  state = transitionRecoveryConsent(state, {
    type: 'explicit-owner-consent',
    exportSha256: f.preview.sha256,
    selectedMessageIds: ['user-2'],
  });
  const draft = await buildLocalRecoveryHandoffDraft({
    ...f.request,
    ...prepareRecoveryHandoffSelection(state),
  });
  assert.equal(draft.selectedCount, 1);
  assert.match(draft.text, /Unselected personal-free fixture/);
  assert.doesNotMatch(draft.text, /Synthetic recovery request/);
});
test('a newly previewed export invalidates consent even if contents are unchanged', async () => {
  const f = await setup();
  let state = selectAndConsent(f.preview);
  state = transitionRecoveryConsent(state, { type: 'validated-preview', preview: f.preview });
  assert.equal(state.stage, 'previewed');
  assert.throws(() => prepareRecoveryHandoffSelection(state), /copy-ready/i);
});
