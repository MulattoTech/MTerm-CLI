// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { buildVerificationSummary, verifyVerificationSummary } from '../scripts/verification-summary.mjs';

const scope = { sourceRevision: 'a'.repeat(40), environmentId: 'windows-node24.21.0-focused' };
const sha = (x) => createHash('sha256').update(x).digest('hex');
const tap = (duration = '4.125001', ok = true) =>
  Buffer.from(
    [
      'TAP version 13',
      (ok ? 'ok' : 'not ok') + ' 1 - synthetic-private-test',
      '  ---',
      '  message: synthetic-private-diagnostic',
      '  ...',
      '1..1',
      '# tests 1',
      '# suites 0',
      '# pass ' + (ok ? 1 : 0),
      '# fail ' + (ok ? 0 : 1),
      '# cancelled 0',
      '# skipped 0',
      '# todo 0',
      '# duration_ms ' + duration,
      '',
    ].join('\n'),
  );
const observed = (suiteId = 'continuity', duration = '4.125001', ok = true) => {
  const bytes = tap(duration, ok);
  return {
    suiteId,
    state: 'observed',
    expectedTests: 1,
    receipt: {
      schemaVersion: 1,
      repositoryId: 'MulattoTech.MTerm-CLI',
      ...scope,
      suiteId,
      exitCode: ok ? 0 : 1,
      evidenceSha256: sha(bytes),
    },
    bytes,
  };
};
const unavailable = (suiteId, reason = 'not_run') => ({ suiteId, state: 'unobserved', reason });
const input = () => [
  observed(),
  observed('root-policy', '2.5'),
  unavailable('capability-quality-artifact'),
  unavailable('full-package', 'dependency_blocked'),
];
const build = (entries = input(), context = scope) => buildVerificationSummary(context, entries);
const parse = (e) => JSON.parse(e.json);
test('verified receipts produce deterministic privacy-minimized counts and exact durations', () => {
  const out = build();
  const report = parse(out);
  assert.equal(out.sha256, sha(out.json));
  assert.equal(report.schemaVersion, 1);
  assert.equal(report.observedSuites, 2);
  assert.equal(report.totalObservedTests, 2);
  assert.equal(report.totalObservedPassed, 2);
  assert.equal(report.sumReportedDurationNs, 6625001);
  assert.equal(report.durationBasis, 'sum_of_reported_suite_elapsed_not_wall_clock');
  assert.equal(report.coverage, 'partial_observations_only');
  assert.equal(report.manualReviewRequired, true);
  assert.equal(report.accepted, false);
  assert.equal(report.suites[0].reportedDurationNs, 4125001);
  assert.equal(report.suites[2].reportedDurationNs, null);
  assert.equal(report.suites[3].status, 'unobserved');
  assert.equal(report.suites[3].reason, 'dependency_blocked');
  assert.equal(report.suites[3].tests, null);
  assert.equal(out.json.includes('synthetic-private'), false);
});
test('ordering is stable and exact source reconstruction is required', () => {
  const a = build(),
    b = build(input().reverse());
  assert.deepEqual(a, b);
  assert.deepEqual(verifyVerificationSummary(a.json, a.sha256, scope, input()), parse(a));
});
test('non-green evidence is preserved without awarding acceptance', () => {
  const r = parse(build([observed('continuity', '4.0', false), ...input().slice(1)]));
  assert.equal(r.suites[0].status, 'not_all_passed');
  assert.equal(r.suites[0].failed, 1);
  assert.equal(r.totalObservedPassed, 1);
  assert.equal(r.accepted, false);
});
test('all-unobserved summaries retain unknown counts and durations', () => {
  const r = parse(build(input().map((x) => unavailable(x.suiteId))));
  assert.equal(r.observedSuites, 0);
  assert.equal(r.sumReportedDurationNs, null);
  assert.equal(r.totalObservedTests, null);
  assert.equal(r.totalObservedPassed, null);
});
test('missing, duplicate and unsupported suite slots fail closed', () => {
  assert.throws(() => build(input().slice(0, 3)), /VERIFICATION_SUMMARY/);
  assert.throws(() => build([input()[0], ...input().slice(0, 3)]), /VERIFICATION_SUMMARY/);
  assert.throws(() => build([...input().slice(0, 3), unavailable('other')]), /VERIFICATION_SUMMARY/);
});
test('source or suite mismatch, evidence tampering and unsupported environment fail closed', () => {
  const x = input();
  x[0].receipt.sourceRevision = 'b'.repeat(40);
  assert.throws(() => build(x), /SCOPE/);
  const y = input();
  y[0].bytes = tap('7');
  assert.throws(() => build(y), /INTEGRITY/);
  assert.throws(() => build(input(), { ...scope, environmentId: 'private-host' }), /VERIFICATION_SUMMARY/);
});
test('full package cannot be marked observed from a focused receipt', () => {
  assert.throws(() => build([...input().slice(0, 3), observed('full-package')]), /VERIFICATION_SUMMARY/);
});
test('duration bound, precision and syntax are explicit', () => {
  for (const d of ['86400001', '0.1234567', '1e3', '-1', '9999999999999999999999999999999999999999999999999'])
    assert.throws(
      () => build([observed('continuity', d), ...input().slice(1)]),
      /QUALITY_RECEIPT|VERIFICATION_SUMMARY/,
    );
  assert.equal(
    parse(build([observed('continuity', '0'), ...input().slice(1)])).suites[0].reportedDurationNs,
    0,
  );
});
test('metadata is strict and raw diagnostic fields cannot leak', () => {
  assert.throws(
    () => build([{ ...input()[0], command: 'synthetic' }, ...input().slice(1)]),
    /VERIFICATION_SUMMARY/,
  );
  assert.throws(
    () => build([...input().slice(0, 3), { ...unavailable('full-package'), reason: 'private-text' }]),
    /VERIFICATION_SUMMARY/,
  );
  let called = false;
  const x = input();
  Object.defineProperty(x[0], 'bytes', {
    enumerable: true,
    get() {
      called = true;
      return tap();
    },
  });
  assert.throws(() => build(x), /VERIFICATION_SUMMARY/);
  assert.equal(called, false);
});
test('altered or rehashed summaries fail exact reconstruction', () => {
  const a = build(),
    obj = parse(a);
  obj.totalObservedTests = 100;
  const altered = JSON.stringify(obj);
  assert.throws(() => verifyVerificationSummary(altered, a.sha256, scope, input()), /INTEGRITY/);
  assert.throws(() => verifyVerificationSummary(altered, sha(altered), scope, input()), /REFERENCE_MISMATCH/);
  assert.throws(
    () =>
      verifyVerificationSummary(a.json, a.sha256, scope, [observed('continuity', '1'), ...input().slice(1)]),
    /REFERENCE_MISMATCH/,
  );
});
