// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-live-readiness (OpenAI / GPT-6; self-reported)
import nodeTest from 'node:test';

// A Windows feature: permissions, DPAPI, named pipes and NT paths.
const test = process.platform === 'win32' ? nodeTest : nodeTest.skip;
import assert from 'node:assert/strict';
import {
  assessLiveCaptureReadiness,
  LIVE_CAPTURE_REQUIREMENTS,
} from '../dist/conversation-retention-live-readiness.js';

const obs = (requirement, verifiedBy = 'offline-fixture') => ({
  requirement,
  evidenceDigest: 'a'.repeat(64),
  observedAt: '2026-11-16T12:00:00.000Z',
  verifiedBy,
});
test('missing all independent guarantees refuses activation and mutation', () => {
  const report = assessLiveCaptureReadiness([]);
  assert.equal(report.assessment, 'not-authorized');
  assert.equal(report.readyForLiveCapture, false);
  assert.equal(report.captureEnabled, false);
  assert.equal(report.canMutatePermissions, false);
  assert.equal(report.findings.length, 7);
  assert.ok(report.findings.every((f) => f.status === 'missing'));
});
test('even a full list of self-asserted review evidence never authorizes live capture', () => {
  const evidence = LIVE_CAPTURE_REQUIREMENTS.map((r) => obs(r, 'human-review'));
  const report = assessLiveCaptureReadiness(evidence);
  assert.ok(report.findings.every((f) => f.status === 'review-only'));
  assert.equal(report.readyForLiveCapture, false);
  assert.equal(report.canMutatePermissions, false);
  assert.doesNotMatch(JSON.stringify(report), /owner SID|secret key|transcript content/i);
});
test('missing independent origin or caller provenance stays missing', () => {
  const report = assessLiveCaptureReadiness([obs('authenticated-owner-consent')]);
  assert.equal(report.findings.find((x) => x.requirement === 'native-caller-identity').status, 'missing');
  assert.equal(report.findings.find((x) => x.requirement === 'trusted-browser-origin').status, 'missing');
  assert.equal(report.readyForLiveCapture, false);
});
test('duplicate, malformed, unknown and invalid time evidence refuse review', () => {
  assert.throws(
    () => assessLiveCaptureReadiness([obs('native-caller-identity'), obs('native-caller-identity')]),
    /untrusted|duplicate/i,
  );
  assert.throws(() => assessLiveCaptureReadiness([obs('unknown')]), /untrusted/i);
  assert.throws(
    () => assessLiveCaptureReadiness([{ ...obs('native-caller-identity'), evidenceDigest: 'bad' }]),
    /untrusted/i,
  );
  assert.throws(
    () => assessLiveCaptureReadiness([{ ...obs('native-caller-identity'), observedAt: 'never' }]),
    /untrusted/i,
  );
  assert.throws(
    () => assessLiveCaptureReadiness([{ ...obs('native-caller-identity'), verifiedBy: 'system-attested' }]),
    /untrusted/i,
  );
});
test('reports are deterministic and never include raw evidence content', () => {
  const a = assessLiveCaptureReadiness([obs('private-acl-attestation')]);
  const b = assessLiveCaptureReadiness([obs('private-acl-attestation')]);
  assert.deepEqual(a, b);
  assert.match(a.reportDigest, /^[a-f0-9]{64}$/);
  assert.deepEqual(Object.keys(a.findings[0]).sort(), ['evidenceDigest', 'requirement', 'status']);
});
