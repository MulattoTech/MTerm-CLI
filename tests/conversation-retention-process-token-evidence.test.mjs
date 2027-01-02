// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-process-token-evidence (OpenAI / GPT-6; self-reported)
import nodeTest from 'node:test';

// Needs Windows (named pipes, DPAPI, whoami, NT paths).
const test = process.platform === 'win32' ? nodeTest : nodeTest.skip;
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(
  new URL('../scripts/conversation-retention-process-token-evidence.ps1', import.meta.url),
);
const invoke = (...args) => {
  const result = spawnSync('pwsh', ['-NoProfile', '-File', script, ...args], {
    encoding: 'utf8',
    timeout: 15000,
  });
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout.trim());
};
test('OS current identity is fingerprinted without publishing SID or account', () => {
  const first = invoke();
  const again = invoke();
  assert.equal(first.currentProcessTokenObserved, true);
  assert.match(first.principalFingerprint, /^[a-f0-9]{64}$/);
  assert.equal(first.principalFingerprint, again.principalFingerprint);
  assert.equal(first.remoteCallerAuthenticated, false);
  assert.equal(first.authorizesMutation, false);
  assert.deepEqual(
    Object.keys(first).sort(),
    [
      'authorizesMutation',
      'currentProcessTokenObserved',
      'principalFingerprint',
      'remoteCallerAuthenticated',
    ].sort(),
  );
});
test('unexpected arguments refuse all identity evidence', () => {
  assert.deepEqual(invoke('--caller', 'someone'), {
    currentProcessTokenObserved: false,
    reason: 'unavailable',
    remoteCallerAuthenticated: false,
    authorizesMutation: false,
  });
});
test('no output may report remote caller authentication or permissions', () => {
  for (const result of [invoke(), invoke('--invalid')]) {
    assert.equal(result.remoteCallerAuthenticated, false);
    assert.equal(result.authorizesMutation, false);
    assert.ok(!('sid' in result) && !('username' in result));
  }
});
