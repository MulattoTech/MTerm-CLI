// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-windows-provenance (OpenAI / GPT-6; self-reported)
import assert from 'node:assert/strict';
import nodeTest from 'node:test';

// A Windows feature: permissions, DPAPI, named pipes and NT paths.
const test = process.platform === 'win32' ? nodeTest : nodeTest.skip;
import { reviewWindowsProvenance } from '../dist/conversation-retention-windows-provenance.js';

const snapshot = {
  parentPid: 1234,
  parentImagePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  queriedWithLimitedRights: true,
};
const stdio = { transport: 'stdio', processSnapshot: snapshot, namedPipeClientPid: null };
function denied(input, status, reason) {
  const result = reviewWindowsProvenance(input);
  assert.equal(result.status, status);
  assert.equal(result.reason, reason);
  assert.equal(result.processAuthenticated, false);
  assert.equal(result.permitsRecording, false);
  assert.equal(result.permitsAclMutation, false);
}
test('snapshot parent executable on native stdio remains candidate only', () => {
  denied(stdio, 'candidate-review-only', 'snapshot-only');
  denied({ ...stdio, processSnapshot: null }, 'insufficient', 'no-process-evidence');
});
test('named pipe PID cannot be promoted to stdio provenance', () => {
  denied({ ...stdio, namedPipeClientPid: 1234 }, 'invalid', 'stdio-not-named-pipe');
  denied(
    { transport: 'owned-named-pipe', namedPipeClientPid: 1234, processSnapshot: snapshot },
    'candidate-review-only',
    'pipe-candidate-only',
  );
  denied(
    { transport: 'owned-named-pipe', namedPipeClientPid: null, processSnapshot: snapshot },
    'insufficient',
    'no-process-evidence',
  );
});
test('malformed, fabricated or privileged-looking records do not authenticate', () => {
  for (const input of [
    null,
    {},
    { ...stdio, authenticated: true },
    { ...stdio, processSnapshot: { ...snapshot, parentPid: -1 } },
    { ...stdio, processSnapshot: { ...snapshot, parentImagePath: '..\\chrome.exe' } },
    { ...stdio, processSnapshot: { ...snapshot, queriedWithLimitedRights: false } },
    { ...stdio, namedPipeClientPid: '1234' },
  ]) {
    denied(input, 'invalid', 'malformed');
  }
});
