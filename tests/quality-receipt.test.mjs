// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { reviewFlatTestReceipt } from '../scripts/quality-receipt.mjs';
const identity = {
  repositoryId: 'fixture-project',
  sourceRevision: 'a'.repeat(40),
  suiteId: 'fixture-suite',
  environmentId: 'fixture-node24',
};
const expected = { ...identity, expectedTests: 2 };
const sha = (b) => createHash('sha256').update(b).digest('hex');
function tap(
  lines = ['ok 1 - synthetic first', 'ok 2 - synthetic second'],
  counts = { pass: 2, fail: 0, cancelled: 0, skipped: 0, todo: 0 },
  n = 2,
) {
  return Buffer.from(
    [
      'TAP version 13',
      ...lines,
      '1..' + n,
      '# tests ' + n,
      '# suites 0',
      ...Object.entries(counts).map(([k, v]) => '# ' + k + ' ' + v),
      '# duration_ms 4.25',
      '',
    ].join('\n'),
  );
}
const receipt = (bytes, exitCode = 0, patch = {}) => ({
  schemaVersion: 1,
  ...identity,
  exitCode,
  evidenceSha256: sha(bytes),
  ...patch,
});
const review = (bytes = tap(), exit = 0, patch = {}, scope = {}) =>
  reviewFlatTestReceipt(receipt(bytes, exit, patch), { ...expected, ...scope }, bytes);

test('exact successful flat receipt produces observed passing result, never acceptance', () => {
  const r = review();
  assert.deepEqual(r, {
    status: 'all_passed_observed',
    tests: 2,
    passed: 2,
    failed: 0,
    cancelled: 0,
    skipped: 0,
    todo: 0,
    manualReviewRequired: true,
    accepted: false,
  });
});
test('explicit failure is not a passing observation', () => {
  const r = review(
    tap(['ok 1 - synthetic first', 'not ok 2 - synthetic second'], {
      pass: 1,
      fail: 1,
      cancelled: 0,
      skipped: 0,
      todo: 0,
    }),
    1,
  );
  assert.equal(r.status, 'not_all_passed');
  assert.equal(r.failed, 1);
});
test('cancelled tests remain distinct from failures', () => {
  const r = review(
    tap(['ok 1 - synthetic first', 'not ok 2 - synthetic second'], {
      pass: 1,
      fail: 0,
      cancelled: 1,
      skipped: 0,
      todo: 0,
    }),
    1,
  );
  assert.equal(r.cancelled, 1);
  assert.equal(r.status, 'not_all_passed');
});
test('skip and todo directives do not award a passing observation', () => {
  const r = review(
    tap(['ok 1 - synthetic first # SKIP', 'not ok 2 - synthetic second # TODO later'], {
      pass: 0,
      fail: 0,
      cancelled: 0,
      skipped: 1,
      todo: 1,
    }),
  );
  assert.equal(r.status, 'not_all_passed');
  assert.equal(r.skipped, 1);
  assert.equal(r.todo, 1);
});
test('exit status must agree with the supplied result counts', () => {
  assert.throws(() => review(tap(), 1), /QUALITY_RECEIPT_CONFLICT/);
  assert.throws(
    () =>
      review(
        tap(['ok 1 - first', 'not ok 2 - second'], { pass: 1, fail: 1, cancelled: 0, skipped: 0, todo: 0 }),
        0,
      ),
    /QUALITY_RECEIPT_CONFLICT/,
  );
});
test('test plan, numbered rows and counts cannot silently disagree', () => {
  for (const bytes of [
    tap(['ok 1 - first', 'ok 1 - duplicate']),
    tap(['ok 2 - first', 'ok 1 - second']),
    tap(['ok 1 - first']),
    tap(['ok 1 - first', 'ok 2 - second'], { pass: 1, fail: 1, cancelled: 0, skipped: 0, todo: 0 }),
    tap(['ok 1 - first', 'ok 2 - second'], { pass: 3, fail: 0, cancelled: 0, skipped: 0, todo: 0 }),
  ])
    assert.throws(() => review(bytes), /QUALITY_RECEIPT/);
  assert.throws(() => review(tap(), 0, {}, { expectedTests: 3 }), /QUALITY_RECEIPT_CONFLICT/);
});
test('nested or unsupported result formats are refused', () => {
  for (const line of [
    '    ok 1 - nested',
    '    1..1',
    'Bail out! synthetic',
    '# pass 2',
    '1..2',
    'TAP version 13',
    'ok bogus',
  ]) {
    assert.throws(() => review(tap(['ok 1 - first', line, 'ok 2 - second'])), /QUALITY_RECEIPT/);
  }
  const nested = Buffer.from(tap().toString().replace('# suites 0', '# suites 1'));
  assert.throws(() => review(nested), /QUALITY_RECEIPT/);
});
test('truncated, empty and invalid byte evidence cannot qualify', () => {
  for (const bytes of [
    Buffer.from(''),
    Buffer.from(tap().toString().replace('# duration_ms 4.25', '')),
    Buffer.from([0xff]),
    Buffer.alloc(2097153),
  ])
    assert.throws(() => review(bytes), /QUALITY_RECEIPT/);
  assert.throws(
    () =>
      review(
        tap([], { pass: 0, fail: 0, cancelled: 0, skipped: 0, todo: 0 }, 0),
        0,
        {},
        { expectedTests: 0 },
      ),
    /QUALITY_RECEIPT/,
  );
});
test('SHA256 and identity are required even for apparently valid results', () => {
  assert.throws(() => review(tap(), 0, { evidenceSha256: '0'.repeat(64) }), /INTEGRITY/);
  for (const key of Object.keys(identity))
    assert.throws(
      () => review(tap(), 0, {}, { [key]: key === 'sourceRevision' ? 'b'.repeat(40) : 'different' }),
      /SCOPE/,
    );
});
test('strict shapes reject free text, accessors and invalid field types', () => {
  for (const patch of [
    { schemaVersion: 2 },
    { command: 'synthetic' },
    { output: 'synthetic' },
    { exitCode: -1 },
    { exitCode: 0.5 },
    { sourceRevision: 'main' },
    { suiteId: '../synthetic' },
  ])
    assert.throws(() => review(tap(), 0, patch), /QUALITY_RECEIPT/);
  const bytes = tap();
  const r = receipt(bytes);
  let called = false;
  Object.defineProperty(r, 'exitCode', {
    enumerable: true,
    get() {
      called = true;
      return 0;
    },
  });
  assert.throws(() => reviewFlatTestReceipt(r, expected, bytes), /QUALITY_RECEIPT/);
  assert.equal(called, false);
});
test('CRLF receipt bytes are hashed exactly and parsed without changing the pin', () => {
  const bytes = Buffer.from(tap().toString().replace(/\n/g, '\r\n'));
  assert.equal(review(bytes).status, 'all_passed_observed');
  assert.throws(() => reviewFlatTestReceipt(receipt(tap()), expected, bytes), /INTEGRITY/);
});
test('report never returns raw test names or diagnostic content', () => {
  const bytes = tap([
    'ok 1 - synthetic-private-name',
    '  ---',
    '  message: synthetic-private-value',
    '  ...',
    'ok 2 - synthetic other',
  ]);
  const r = review(bytes);
  assert.equal(JSON.stringify(r).includes('synthetic-private'), false);
});

test('identity and digest fields reject trailing line terminators; ambiguous CR input fails', () => {
  const bytes = tap();
  const badScope = { ...identity, suiteId: identity.suiteId + '\n' };
  assert.throws(
    () =>
      reviewFlatTestReceipt(
        { schemaVersion: 1, ...badScope, exitCode: 0, evidenceSha256: sha(bytes) },
        { ...badScope, expectedTests: 2 },
        bytes,
      ),
    /QUALITY_RECEIPT/,
  );
  assert.throws(() => review(bytes, 0, { evidenceSha256: sha(bytes) + '\n' }), /QUALITY_RECEIPT/);
  assert.throws(
    () => review(Buffer.from(tap().toString().replace('synthetic first', 'synthetic\rfirst'))),
    /QUALITY_RECEIPT/,
  );
});

test('diagnostic sections must be complete and attached to a test result', () => {
  const invalidLayouts = [
    ['  ---', '  duration_ms: 1', '  ...', 'ok 1 - first', 'ok 2 - second'],
    ['ok 1 - first', '  ---', '  duration_ms: 1', 'ok 2 - second'],
    ['ok 1 - first', '  ...', 'ok 2 - second'],
    ['ok 1 - first', '  duration_ms: 1', 'ok 2 - second'],
    ['ok 1 - first', '  ---', '  ...', '  ---', '  ...', 'ok 2 - second'],
  ];
  for (const lines of invalidLayouts) assert.throws(() => review(tap(lines)), /QUALITY_RECEIPT/);
});
test('supported diagnostic blocks may contain nested diagnostic text without exposing it', () => {
  const result = review(
    tap([
      'ok 1 - first',
      '  ---',
      '  duration_ms: 1',
      '  message: |-',
      '    synthetic diagnostic line',
      '  ...',
      '# Subtest: second',
      'ok 2 - second',
    ]),
  );
  assert.equal(result.status, 'all_passed_observed');
  assert.equal(JSON.stringify(result).includes('synthetic diagnostic line'), false);
});
test('receipt diagnostic text rejects isolated carriage returns but permits valid CRLF', () => {
  const raw = tap(['ok 1 - first', '  ---', '  message: synthetic\rvalue', '  ...', 'ok 2 - second']);
  assert.throws(() => review(raw), /QUALITY_RECEIPT/);
  assert.equal(
    review(Buffer.from(tap().toString().replace('synthetic first\n', 'synthetic first\r\n'))).status,
    'all_passed_observed',
  );
});
test('receipt duration is bounded and has supported decimal precision', () => {
  for (const elapsed of ['86400001', '0.1234567', '86400000.000001'])
    assert.throws(() => review(Buffer.from(tap().toString().replace('4.25', elapsed))), /QUALITY_RECEIPT/);
  for (const elapsed of ['0', '86400000', '0.123456'])
    assert.equal(
      review(Buffer.from(tap().toString().replace('4.25', elapsed))).status,
      'all_passed_observed',
    );
});

test('an unusually written skip or todo directive is refused, never counted as a pass', () => {
  for (const name of [
    'synthetic second #  SKIP',
    'synthetic second #SKIP',
    'synthetic second  #\tTODO',
    'synthetic second # skipped later',
    'synthetic second \\\\# SKIP done #SKIP',
  ])
    assert.throws(() => review(tap(['ok 1 - synthetic first', 'ok 2 - ' + name])), name);
});
test('a hash that the test runner escaped is part of the test name', () => {
  const r = review(tap(['ok 1 - synthetic first', 'ok 2 - issue \\# SKIP wording']));
  assert.equal(r.status, 'all_passed_observed');
  assert.equal(r.passed, 2);
});
