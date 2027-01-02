// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-native-process-observer (OpenAI / GPT-6; self-reported)
import assert from 'node:assert/strict';
import nodeTest from 'node:test';

// A Windows feature: permissions, DPAPI, named pipes and NT paths.
const test = process.platform === 'win32' ? nodeTest : nodeTest.skip;
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const observer = fileURLToPath(
  new URL('../scripts/conversation-retention-native-process-observer.ps1', import.meta.url),
);
const pwsh = 'C:\\Program Files\\PowerShell\\7\\pwsh.exe';
const execute = (pid) =>
  spawnSync(pwsh, ['-NoProfile', '-NonInteractive', '-File', observer, '-TargetProcessId', String(pid)], {
    encoding: 'utf8',
    timeout: 15000,
    windowsHide: true,
  });

test(
  'held Win32 handle observes only disposable child process and closes safely',
  { skip: process.platform !== 'win32' },
  () => {
    const child = spawn(pwsh, ['-NoProfile', '-NonInteractive', '-Command', 'Start-Sleep -Seconds 15'], {
      stdio: 'ignore',
      windowsHide: true,
    });
    try {
      assert.ok(Number.isSafeInteger(child.pid) && child.pid > 0);
      const result = execute(child.pid);
      assert.equal(result.status, 0, result.stderr);
      const observation = JSON.parse(result.stdout.trim());
      assert.equal(observation.pid, child.pid);
      assert.equal(observation.parentPid, process.pid);
      assert.equal(observation.parentHandleObserved, true);
      assert.match(observation.parentCreationFiletime, /^[1-9][0-9]+$/);
      assert.ok(BigInt(observation.parentCreationFiletime) <= BigInt(observation.creationFiletime));
      assert.match(observation.parentImagePath, /node\.exe$/i);
      assert.equal(observation.parentageAuthenticated, false);
      assert.match(observation.creationFiletime, /^[1-9][0-9]+$/);
      assert.match(observation.imagePath, /pwsh\.exe$/i);
      assert.equal(observation.source, 'win32-held-handle');
      assert.equal(observation.recordingAuthorized, false);
      assert.equal(observation.aclMutationAuthorized, false);
    } finally {
      if (child.exitCode === null) child.kill();
    }
  },
);

test('missing process identity fails without success JSON', { skip: process.platform !== 'win32' }, () => {
  const result = execute(2147483647);
  assert.notEqual(result.status, 0);
  assert.doesNotMatch(result.stdout, /"source":"win32-held-handle"/);
});

test('malformed target PID fails before process query', { skip: process.platform !== 'win32' }, () => {
  const result = execute(0);
  assert.notEqual(result.status, 0);
  assert.doesNotMatch(result.stdout, /"recordingAuthorized"/);
});
