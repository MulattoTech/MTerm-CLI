// SPDX-License-Identifier: MIT
// Offline diagnostic export from explicitly admitted focused test receipts.
import { createHash } from 'node:crypto';
import { reviewFlatTestReceipt } from './quality-receipt.mjs';
const SUITES = ['continuity', 'root-policy', 'capability-quality-artifact', 'full-package'];
const REASONS = ['not_run', 'dependency_blocked', 'unsupported', 'evidence_unavailable'];
const REV = /^[a-f0-9]{40}$/;
const HASH = /^[a-f0-9]{64}$/;
const ENV = /^(windows|linux|macos)-node[0-9]{1,2}\.[0-9]{1,3}\.[0-9]{1,3}-focused$/;
const MAX_BYTES = 32768;
const invalid = () => {
  throw new Error('INVALID_VERIFICATION_SUMMARY');
};
function exact(v, p) {
  if (typeof v !== 'string' || p.exec(v)?.[0] !== v) invalid();
  return v;
}
function fields(input, keys) {
  if (
    input === null ||
    typeof input !== 'object' ||
    (Object.getPrototypeOf(input) !== Object.prototype && Object.getPrototypeOf(input) !== null)
  )
    invalid();
  const own = Reflect.ownKeys(input);
  if (own.length !== keys.length || own.some((k) => typeof k !== 'string' || !keys.includes(k))) invalid();
  const result = Object.create(null);
  for (const k of keys) {
    const d = Object.getOwnPropertyDescriptor(input, k);
    if (!d || !d.enumerable || !('value' in d)) invalid();
    result[k] = d.value;
  }
  return result;
}
function getData(input, key) {
  if (input === null || typeof input !== 'object') invalid();
  const d = Object.getOwnPropertyDescriptor(input, key);
  if (!d || !d.enumerable || !('value' in d)) invalid();
  return d.value;
}
function items(input) {
  if (
    !Array.isArray(input) ||
    input.length !== SUITES.length ||
    Reflect.ownKeys(input).length !== input.length + 1
  )
    invalid();
  return Array.from({ length: input.length }, (_, i) => getData(input, String(i)));
}
const digest = (x) => createHash('sha256').update(x, 'utf8').digest('hex');
// Convert exact decimal ms to integer ns; reject unsupported precision and >24h.
function reportedDurationNs(bytes) {
  const lines = new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/\r\n/g, '\n').split('\n');
  if (lines.at(-1) === '') lines.pop();
  const m = /^# duration_ms (0|[1-9][0-9]{0,7})(?:\.([0-9]{1,6}))?$/.exec(lines.at(-1) ?? '');
  if (!m || m[0] !== lines.at(-1)) invalid();
  const ns = Number(m[1]) * 1000000 + Number((m[2] ?? '').padEnd(6, '0'));
  if (!Number.isSafeInteger(ns) || ns > 86400000000000) invalid();
  return ns;
}
/**
 * Fixed focused suites, historical receipt consistency only. Caller independently
 * admits source, expected test selection, receipt provenance, byte pins and exit
 * observations. No collection, commands, storage admission, telemetry, billing,
 * model activity, actual package qualification, or acceptance. No raw test text
 * leaves this function. Reported durations are not independently measured.
 */
export function buildVerificationSummary(scopeInput, observations) {
  const c = fields(scopeInput, ['sourceRevision', 'environmentId']);
  const scope = { sourceRevision: exact(c.sourceRevision, REV), environmentId: exact(c.environmentId, ENV) };
  const bySuite = new Map();
  for (const value of items(observations)) {
    const state = getData(value, 'state');
    const d = fields(
      value,
      state === 'observed'
        ? ['suiteId', 'state', 'expectedTests', 'receipt', 'bytes']
        : ['suiteId', 'state', 'reason'],
    );
    if (!SUITES.includes(d.suiteId) || bySuite.has(d.suiteId)) invalid();
    let row;
    if (state === 'unobserved') {
      if (!REASONS.includes(d.reason)) invalid();
      row = {
        suiteId: d.suiteId,
        status: 'unobserved',
        reason: d.reason,
        evidenceSha256: null,
        tests: null,
        passed: null,
        failed: null,
        cancelled: null,
        skipped: null,
        todo: null,
        reportedDurationNs: null,
      };
    } else if (state === 'observed') {
      if (d.suiteId === 'full-package' || !(d.bytes instanceof Uint8Array) || d.bytes.byteLength > 2097152)
        invalid();
      // A bounded snapshot shared by receipt verification and duration calculation.
      const bytes = Buffer.from(d.bytes);
      const r = reviewFlatTestReceipt(
        d.receipt,
        {
          repositoryId: 'MulattoTech.MTerm-CLI',
          ...scope,
          suiteId: d.suiteId,
          expectedTests: d.expectedTests,
        },
        bytes,
      );
      row = {
        suiteId: d.suiteId,
        status: r.status,
        reason: null,
        evidenceSha256: digest(bytes),
        tests: r.tests,
        passed: r.passed,
        failed: r.failed,
        cancelled: r.cancelled,
        skipped: r.skipped,
        todo: r.todo,
        reportedDurationNs: reportedDurationNs(bytes),
      };
    } else invalid();
    bySuite.set(d.suiteId, row);
  }
  const suites = SUITES.map((s) => bySuite.get(s));
  if (suites.some((x) => !x)) invalid();
  const known = suites.filter((s) => s.status !== 'unobserved');
  const sum = (key) => (known.length ? known.reduce((n, s) => n + s[key], 0) : null);
  const report = {
    schemaVersion: 1,
    ...scope,
    coverage: 'partial_observations_only',
    durationBasis: 'sum_of_reported_suite_elapsed_not_wall_clock',
    observedSuites: known.length,
    totalObservedTests: sum('tests'),
    totalObservedPassed: sum('passed'),
    sumReportedDurationNs: sum('reportedDurationNs'),
    suites,
    manualReviewRequired: true,
    accepted: false,
  };
  const json = JSON.stringify(report);
  if (Buffer.byteLength(json, 'utf8') > MAX_BYTES) invalid();
  return { json, sha256: digest(json) };
}
/** Exact reconstruction from separately admitted inputs, not an attestation. */
export function verifyVerificationSummary(json, expectedSha256, scope, observations) {
  if (typeof json !== 'string' || Buffer.byteLength(json, 'utf8') > MAX_BYTES) invalid();
  if (digest(json) !== exact(expectedSha256, HASH))
    throw new Error('VERIFICATION_SUMMARY_INTEGRITY_MISMATCH');
  const rebuilt = buildVerificationSummary(scope, observations);
  if (rebuilt.json !== json || rebuilt.sha256 !== expectedSha256)
    throw new Error('VERIFICATION_SUMMARY_REFERENCE_MISMATCH');
  return JSON.parse(json);
}
