// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-browser-handoff (OpenAI / GPT-6; self-reported)
import assert from 'node:assert/strict';
import nodeTest from 'node:test';

// A Windows feature: permissions, DPAPI, named pipes and NT paths.
const test = process.platform === 'win32' ? nodeTest : nodeTest.skip;
import {
  buildNativeMessagingManifest,
  buildExtensionPermissionManifest,
} from '../dist/conversation-retention-handoff.js';

const extensionId = 'abcdefghijklmnopabcdefghijklmnop';
const executable = 'C:\\MTechLabs\\ChatContinuity\\bin\\recorder-host.exe';
test('native messaging manifest pins exactly one extension identity and local host', () => {
  const manifest = buildNativeMessagingManifest({ extensionId, executable });
  assert.equal(manifest.name, 'com.mtechlabs.chatcontinuity');
  assert.equal(manifest.type, 'stdio');
  assert.deepEqual(manifest.allowed_origins, [`chrome-extension://${extensionId}/`]);
  assert.equal(manifest.path, executable);
});
test('browser permissions are minimal and chatgpt.com scoped', () => {
  const extension = buildExtensionPermissionManifest({ extensionId });
  assert.deepEqual(extension.permissions, ['nativeMessaging', 'storage']);
  assert.deepEqual(extension.host_permissions, ['https://chatgpt.com/*']);
  assert.equal(extension.content_scripts[0].matches[0], 'https://chatgpt.com/*');
  assert.ok(!JSON.stringify(extension).includes('<all_urls>'));
  assert.ok(!JSON.stringify(extension).includes('cookies'));
});
test('untrusted extension ids and arbitrary host paths are refused', () => {
  for (const id of ['', 'not-an-extension-id', 'a'.repeat(31), 'z'.repeat(32)]) {
    assert.throws(() => buildNativeMessagingManifest({ extensionId: id, executable }));
  }
  for (const path of [
    'C:\\temp\\host.cmd',
    '..\\recorder.exe',
    '\\\\server\\share\\recorder.exe',
    'C:\\good\\evil.exe" --arg',
  ]) {
    assert.throws(() => buildNativeMessagingManifest({ extensionId, executable: path }));
  }
});
