// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-root-provenance (OpenAI / GPT-6; self-reported)
import nodeTest from 'node:test';

// A Windows feature: permissions, DPAPI, named pipes and NT paths.
const test = process.platform === 'win32' ? nodeTest : nodeTest.skip;
import assert from 'node:assert/strict';
import { assessRootProvenanceClaims } from '../dist/conversation-retention-root-provenance.js';

const hash = 'a'.repeat(64);
const sid = 'S-1-5-21-111-222-333-1001';
const now = Date.parse('2026-11-16T14:00:00Z');
const good = () => ({
  configuredRootFingerprint: hash,
  heldRootFingerprint: hash,
  expectedCallerSid: sid,
  observedCallerSid: sid,
  observedAtUtcMs: now - 1000,
});
test('matching claimed root and caller is review-only, not attested', () => {
  const result = assessRootProvenanceClaims(good(), now);
  assert.equal(result.status, 'claims-match-review-only');
  assert.equal(result.rootClaimMatches, true);
  assert.equal(result.callerClaimMatches, true);
  assert.equal(result.trustedRootProven, false);
  assert.equal(result.authorizesMutation, false);
  assert.ok(!JSON.stringify(result).includes(sid));
  assert.ok(!JSON.stringify(result).includes(hash));
});
test('mismatched root or caller fails closed independently', () => {
  const changedRoot = { ...good(), heldRootFingerprint: 'b'.repeat(64) };
  const changedCaller = { ...good(), observedCallerSid: 'S-1-5-21-111-222-333-1002' };
  const root = assessRootProvenanceClaims(changedRoot, now);
  const caller = assessRootProvenanceClaims(changedCaller, now);
  assert.equal(root.status, 'no-go');
  assert.equal(root.rootClaimMatches, false);
  assert.equal(root.callerClaimMatches, true);
  assert.equal(caller.status, 'no-go');
  assert.equal(caller.rootClaimMatches, true);
  assert.equal(caller.callerClaimMatches, false);
});
test('stale and future timestamps fail closed', () => {
  for (const observedAtUtcMs of [now - 60001, now + 1]) {
    const result = assessRootProvenanceClaims({ ...good(), observedAtUtcMs }, now);
    assert.equal(result.status, 'no-go');
    assert.equal(result.authorizesMutation, false);
  }
});
test('malformed, injected, or incomplete inputs are denied', () => {
  for (const input of [
    null,
    {},
    { ...good(), extra: true },
    { ...good(), expectedCallerSid: 'admin' },
    { ...good(), configuredRootFingerprint: 'x' },
  ]) {
    assert.deepEqual(assessRootProvenanceClaims(input, now), { status: 'no-go', authorizesMutation: false });
  }
});
