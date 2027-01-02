// SPDX-License-Identifier: MIT
// Development-only consistency checks over caller-admitted flat Node TAP receipts.
import { createHash } from 'node:crypto';
const HASH = /^[a-f0-9]{64}$/;
const REV = /^[a-f0-9]{40}$/;
const LABEL = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,95}$/;
const SCOPE = ['repositoryId', 'sourceRevision', 'suiteId', 'environmentId'];
const MAX_BYTES = 2 * 1024 * 1024;
const MAX_TESTS = 4096;
const invalid = () => {
  throw new Error('INVALID_QUALITY_RECEIPT');
};
const conflict = () => {
  throw new Error('QUALITY_RECEIPT_CONFLICT');
};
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
  for (const key of keys) {
    const d = Object.getOwnPropertyDescriptor(input, key);
    if (!d || !d.enumerable || !('value' in d)) invalid();
    result[key] = d.value;
  }
  return result;
}
function string(value, pattern) {
  if (typeof value !== 'string' || pattern.exec(value)?.[0] !== value) invalid();
  return value;
}
function integer(value, min, max) {
  if (!Number.isSafeInteger(value) || value < min || value > max) invalid();
  return value;
}
function numberLine(line, prefix) {
  if (typeof line !== 'string' || !line.startsWith(prefix)) invalid();
  const raw = line.slice(prefix.length);
  if (!/^(0|[1-9][0-9]{0,3})$/.test(raw)) invalid();
  return integer(Number(raw), 0, MAX_TESTS);
}
/**
 * Verify the exact bytes, declared scope and flat Node test summary only.
 * This is deliberately not a general TAP parser or attestation: the caller
 * must independently admit receipt provenance, exact suite selection, source,
 * environment, and exit observation. No I/O, execution, retry, or acceptance.
 */
export function reviewFlatTestReceipt(receiptInput, expectedInput, evidenceBytes) {
  const receipt = fields(receiptInput, ['schemaVersion', ...SCOPE, 'exitCode', 'evidenceSha256']);
  const expected = fields(expectedInput, [...SCOPE, 'expectedTests']);
  if (receipt.schemaVersion !== 1) invalid();
  for (const k of SCOPE) {
    const pattern = k === 'sourceRevision' ? REV : LABEL;
    if (string(receipt[k], pattern) !== string(expected[k], pattern))
      throw new Error('QUALITY_RECEIPT_SCOPE_MISMATCH');
  }
  const expectedTests = integer(expected.expectedTests, 1, MAX_TESTS);
  const exitCode = integer(receipt.exitCode, 0, 255);
  const hash = string(receipt.evidenceSha256, HASH);
  if (
    !(evidenceBytes instanceof Uint8Array) ||
    evidenceBytes.byteLength < 1 ||
    evidenceBytes.byteLength > MAX_BYTES
  )
    invalid();
  // Pin and decode a single bounded byte snapshot. Never retain raw diagnostic text.
  const bytes = Buffer.from(evidenceBytes);
  if (createHash('sha256').update(bytes).digest('hex') !== hash)
    throw new Error('QUALITY_RECEIPT_INTEGRITY_MISMATCH');
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    invalid();
  }
  if (text.includes('\0')) invalid();
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  if (lines.some((line) => line.includes('\r'))) invalid();
  if (lines.at(-1) === '') lines.pop();
  if (lines.length < 11 || lines[0] !== 'TAP version 13') invalid();
  const tail = lines.slice(-9);
  const tests = numberLine(tail[0], '1..');
  if (tests !== expectedTests || numberLine(tail[1], '# tests ') !== tests) conflict();
  if (numberLine(tail[2], '# suites ') !== 0) invalid();
  const passed = numberLine(tail[3], '# pass ');
  const failed = numberLine(tail[4], '# fail ');
  const cancelled = numberLine(tail[5], '# cancelled ');
  const skipped = numberLine(tail[6], '# skipped ');
  const todo = numberLine(tail[7], '# todo ');
  const duration = /^# duration_ms (0|[1-9][0-9]{0,7})(?:\.([0-9]{1,6}))?$/.exec(tail[8]);
  if (!duration || duration[0] !== tail[8]) invalid();
  const durationNs = Number(duration[1]) * 1000000 + Number((duration[2] ?? '').padEnd(6, '0'));
  if (!Number.isSafeInteger(durationNs) || durationNs > 86400000000000) invalid();
  if (passed + failed + cancelled + skipped + todo !== tests) conflict();
  let rows = 0,
    p = 0,
    f = 0,
    s = 0,
    t = 0;
  let diagnosticOpen = false;
  let mayOpenDiagnostic = false;
  for (const line of lines.slice(1, -9)) {
    if (line === '  ---') {
      if (diagnosticOpen || !mayOpenDiagnostic) invalid();
      diagnosticOpen = true;
      mayOpenDiagnostic = false;
      continue;
    }
    if (line === '  ...') {
      if (!diagnosticOpen) invalid();
      diagnosticOpen = false;
      continue;
    }
    if (/^\s*(?:Bail out!|TAP version |1\.\.)/.test(line) || /^\s+(?:ok|not ok)\b/.test(line)) invalid();
    if (diagnosticOpen) {
      if (line !== '' && !line.startsWith('  ')) invalid();
      continue;
    }
    if (
      line === '' ||
      /^# (?!tests |suites |pass |fail |cancelled |skipped |todo |duration_ms )/.test(line)
    ) {
      mayOpenDiagnostic = false;
      continue;
    }
    if (/^\s/.test(line)) invalid();
    const match = /^(ok|not ok) ([1-9][0-9]{0,3}) - (.+)$/.exec(line);
    if (!match) invalid();
    mayOpenDiagnostic = true;
    rows++;
    if (Number(match[2]) !== rows || rows > MAX_TESTS) conflict();
    const directive = / # (SKIP|TODO)(?:\s.*)?$/i.exec(match[3]);
    // The runner escapes a '#' in a test name, so a bare one must be a directive we recognize.
    if (!directive && match[3].replace(/\\./g, '').includes('#')) invalid();
    if (directive?.[1]?.toUpperCase() === 'SKIP') s++;
    else if (directive?.[1]?.toUpperCase() === 'TODO') t++;
    else if (match[1] === 'ok') p++;
    else f++;
  }
  if (diagnosticOpen) invalid();
  if (rows !== tests || p !== passed || f !== failed + cancelled || s !== skipped || t !== todo) conflict();
  if ((exitCode === 0) !== (failed + cancelled === 0)) conflict();
  return {
    status: passed === tests ? 'all_passed_observed' : 'not_all_passed',
    tests,
    passed,
    failed,
    cancelled,
    skipped,
    todo,
    manualReviewRequired: true,
    accepted: false,
  };
}
