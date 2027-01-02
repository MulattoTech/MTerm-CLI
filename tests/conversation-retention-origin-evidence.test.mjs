// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-origin-evidence (OpenAI / GPT-6; self-reported)
import nodeTest from 'node:test';

// A Windows feature: permissions, DPAPI, named pipes and NT paths.
const test = process.platform === 'win32' ? nodeTest : nodeTest.skip;
import assert from 'node:assert/strict';
import { reviewOriginEvidence } from '../dist/conversation-retention-origin-evidence.js';

const ext = 'a'.repeat(32),
  caller = 'b'.repeat(64);
const input = () => ({
  browser: { claimedExtensionId: ext, observedTransportExtensionId: ext },
  native: { claimedCallerFingerprint: caller, observedOsCallerFingerprint: caller },
});
test('matching claims are candidate-only and never authenticated', () => {
  const report = reviewOriginEvidence(input());
  assert.equal(report.browserOrigin, 'candidate-only');
  assert.equal(report.nativeCaller, 'candidate-only');
  assert.equal(report.authenticated, false);
  assert.equal(report.permitsCapture, false);
  assert.equal(report.permitsAclMutation, false);
});
test('each channel refuses mismatched identity independently', () => {
  const browser = reviewOriginEvidence({
    ...input(),
    browser: {
      claimedExtensionId: ext,
      observedTransportExtensionId: 'c'.repeat(32),
    },
  });
  assert.equal(browser.browserOrigin, 'mismatch');
  assert.equal(browser.nativeCaller, 'candidate-only');
  const native = reviewOriginEvidence({
    ...input(),
    native: {
      claimedCallerFingerprint: caller,
      observedOsCallerFingerprint: 'c'.repeat(64),
    },
  });
  assert.equal(native.nativeCaller, 'mismatch');
  assert.equal(native.browserOrigin, 'candidate-only');
  assert.equal(browser.permitsCapture, false);
  assert.equal(native.permitsAclMutation, false);
});
test('absent observations cannot be passed off as trusted', () => {
  const x = input();
  x.browser.observedTransportExtensionId = null;
  x.native.observedOsCallerFingerprint = null;
  const report = reviewOriginEvidence(x);
  assert.equal(report.browserOrigin, 'missing');
  assert.equal(report.nativeCaller, 'missing');
  assert.equal(report.authenticated, false);
});
test('malformed identities and injected values fail closed', () => {
  const x = input();
  x.browser.claimedExtensionId = 'not-a-chrome-extension-id';
  x.native.observedOsCallerFingerprint = 'b'.repeat(64) + '\nINJECT';
  const report = reviewOriginEvidence(x);
  assert.equal(report.browserOrigin, 'malformed');
  assert.equal(report.nativeCaller, 'malformed');
  assert.equal(report.permitsCapture, false);
  assert.throws(() => reviewOriginEvidence({ browser: x.browser }), /channels/i);
});
test('report remains redacted and deterministic', () => {
  const a = reviewOriginEvidence(input()),
    b = reviewOriginEvidence(input());
  assert.deepEqual(a, b);
  assert.match(a.reviewDigest, /^[a-f0-9]{64}$/);
  assert.doesNotMatch(JSON.stringify(a), new RegExp(ext));
  assert.doesNotMatch(JSON.stringify(a), new RegExp(caller));
});
