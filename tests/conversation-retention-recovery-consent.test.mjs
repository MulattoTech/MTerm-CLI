// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-recovery-consent (OpenAI / GPT-6; self-reported)
import nodeTest from 'node:test';

// A Windows feature: permissions, DPAPI, named pipes and NT paths.
const test = process.platform === 'win32' ? nodeTest : nodeTest.skip;
import assert from 'node:assert/strict';
import {
  initialRecoveryConsentState,
  transitionRecoveryConsent,
  prepareRecoveryHandoffSelection,
} from '../dist/conversation-retention-recovery-consent.js';
const digest = (c) => c.repeat(64);
const preview = (sha = digest('a')) => ({
  schemaVersion: 1,
  captureComplete: false,
  conversationId: 'synthetic-55',
  title: 'Synthetic',
  project: 'Sample',
  messageCount: 3,
  userMessages: 2,
  assistantMessages: 1,
  unfinishedMessages: 0,
  attachmentReferenceCount: 0,
  sha256: sha,
  importPerformed: false,
});
const go = (state, event) => transitionRecoveryConsent(state, event);
test('preview, select, consent produces explicit copy-ready request only', () => {
  let s = initialRecoveryConsentState();
  assert.throws(() => prepareRecoveryHandoffSelection(s), /not copy-ready/i);
  s = go(s, { type: 'validated-preview', preview: preview() });
  assert.equal(s.stage, 'previewed');
  assert.throws(() => prepareRecoveryHandoffSelection(s), /not copy-ready/i);
  s = go(s, { type: 'select-messages', messageIds: ['user-1', 'assistant-1'] });
  assert.equal(s.stage, 'selected');
  assert.throws(() => prepareRecoveryHandoffSelection(s), /not copy-ready/i);
  s = go(s, {
    type: 'explicit-owner-consent',
    exportSha256: digest('a'),
    selectedMessageIds: ['user-1', 'assistant-1'],
  });
  assert.equal(s.stage, 'copy-ready');
  assert.deepEqual(prepareRecoveryHandoffSelection(s), {
    expectedSha256: digest('a'),
    selectedMessageIds: ['user-1', 'assistant-1'],
    explicitOwnerRequest: true,
    includeObservedMessageContent: true,
  });
  assert.equal(s.submitted, false);
  assert.equal(s.clipboardWritten, false);
});
test('changed export checksum discards old selection and consent', () => {
  let s = go(initialRecoveryConsentState(), { type: 'validated-preview', preview: preview() });
  s = go(s, { type: 'select-messages', messageIds: ['user-1'] });
  s = go(s, { type: 'explicit-owner-consent', exportSha256: digest('a'), selectedMessageIds: ['user-1'] });
  const generation = s.consentGeneration;
  s = go(s, { type: 'validated-preview', preview: preview(digest('b')) });
  assert.equal(s.stage, 'previewed');
  assert.deepEqual(s.selectedMessageIds, []);
  assert.ok(s.consentGeneration > generation);
  assert.throws(() => prepareRecoveryHandoffSelection(s), /not copy-ready/i);
  assert.throws(
    () =>
      go(s, { type: 'explicit-owner-consent', exportSha256: digest('a'), selectedMessageIds: ['user-1'] }),
    /fresh/i,
  );
});
test('changed selection, revoke and reset invalidate consent', () => {
  let s = go(initialRecoveryConsentState(), { type: 'validated-preview', preview: preview() });
  s = go(s, { type: 'select-messages', messageIds: ['user-1'] });
  s = go(s, { type: 'explicit-owner-consent', exportSha256: digest('a'), selectedMessageIds: ['user-1'] });
  s = go(s, { type: 'select-messages', messageIds: ['assistant-1'] });
  assert.equal(s.stage, 'selected');
  assert.throws(() => prepareRecoveryHandoffSelection(s), /not copy-ready/i);
  assert.throws(
    () =>
      go(s, { type: 'explicit-owner-consent', exportSha256: digest('a'), selectedMessageIds: ['user-1'] }),
    /fresh/i,
  );
  s = go(s, { type: 'revoke' });
  assert.equal(s.stage, 'previewed');
  assert.deepEqual(s.selectedMessageIds, []);
  s = go(s, { type: 'reset' });
  assert.deepEqual(s, initialRecoveryConsentState());
});
test('bad preview, selection and forged consent sequence are denied', () => {
  let s = initialRecoveryConsentState();
  assert.throws(() => go(s, { type: 'select-messages', messageIds: ['user-1'] }), /preview/i);
  assert.throws(
    () =>
      go(s, { type: 'explicit-owner-consent', exportSha256: digest('a'), selectedMessageIds: ['user-1'] }),
    /fresh/i,
  );
  assert.throws(
    () => go(s, { type: 'validated-preview', preview: { ...preview(), captureComplete: true } }),
    /validated/i,
  );
  s = go(s, { type: 'validated-preview', preview: preview() });
  for (const selected of [
    [],
    ['user-1', 'user-1'],
    ['bad/id'],
    Array.from({ length: 9 }, (_, i) => 'm-' + i),
  ]) {
    assert.throws(() => go(s, { type: 'select-messages', messageIds: selected }), /selection/i);
  }
});
test('all state transitions remain pure and cannot submit or write clipboard', () => {
  const original = initialRecoveryConsentState();
  const selected = ['user-1'];
  const a = go(original, { type: 'validated-preview', preview: preview() });
  const b = go(a, { type: 'select-messages', messageIds: selected });
  selected.push('assistant-1');
  assert.deepEqual(b.selectedMessageIds, ['user-1']);
  assert.equal(original.stage, 'idle');
  for (const state of [original, a, b]) {
    assert.equal(state.clipboardWritten, false);
    assert.equal(state.submitted, false);
  }
});
