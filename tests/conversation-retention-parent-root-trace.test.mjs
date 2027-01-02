// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-parent-root-trace (OpenAI / GPT-6; self-reported)
import nodeTest from 'node:test';

// A Windows feature: permissions, DPAPI, named pipes and NT paths.
const test = process.platform === 'win32' ? nodeTest : nodeTest.skip;
import assert from 'node:assert/strict';
import { assessParentRootBinding } from '../dist/conversation-retention-parent-root-trace.js';

test('relative child can bind to a substituted parent while initial check looked safe', () => {
  const result = assessParentRootBinding({
    checkedParent: 'intended',
    openedParent: 'substituted',
    childParent: 'substituted',
  });
  assert.equal(result.relativeChildBoundToOpenedParent, true);
  assert.equal(result.openedParentMatchesChecked, false);
  assert.equal(result.trustedRootProven, false);
  assert.equal(result.authorizesMutation, false);
});
test('matching synthetic parent does not establish trust or provenance', () => {
  const result = assessParentRootBinding({
    checkedParent: 'intended',
    openedParent: 'intended',
    childParent: 'intended',
  });
  assert.equal(result.relativeChildBoundToOpenedParent, true);
  assert.equal(result.openedParentMatchesChecked, true);
  assert.equal(result.trustedRootProven, false);
  assert.equal(result.authorizesMutation, false);
});
test('mismatched child-parent binding and malformed identities fail closed', () => {
  const mismatch = assessParentRootBinding({
    checkedParent: 'A',
    openedParent: 'B',
    childParent: 'C',
  });
  assert.equal(mismatch.relativeChildBoundToOpenedParent, false);
  assert.equal(mismatch.authorizesMutation, false);
  for (const trace of [null, {}, { checkedParent: 'A', openedParent: 'B', childParent: '' }])
    assert.deepEqual(assessParentRootBinding(trace), { valid: false, authorizesMutation: false });
});
