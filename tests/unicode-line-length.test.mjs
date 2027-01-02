// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import { CodeLinter } from '../dist/quality/linter.js';

const longLines = (report) => report.diagnostics.filter((d) => d.ruleId === 'max-line-length');

test('line-length warnings count Unicode code points rather than UTF-16 code units', async () => {
  const content = '// ' + '😀'.repeat(137);
  assert.equal(Array.from(content).length, 140);
  const report = await CodeLinter.lintFile('sample.js', content);
  assert.equal(report.clean, true);
  assert.equal(longLines(report).length, 0);
});

test('over-limit Unicode lines report the actual count and one-based UTF-16 column', async () => {
  const content = '// ' + '😀'.repeat(137) + 'x';
  const report = await CodeLinter.lintFile('sample.js', content);
  const [warning] = longLines(report);
  assert.equal(report.clean, true);
  assert.equal(longLines(report).length, 1);
  assert.equal(warning.column, 278);
  assert.equal(warning.message, 'Line exceeds 140 characters (141 chars). Consider breaking it up.');
});

test('ASCII boundaries, URL exceptions, and CRLF locations remain unchanged', async () => {
  const content = [
    '// ' + 'x'.repeat(137),
    '// ' + 'x'.repeat(138),
    '// https://example.invalid/' + 'x'.repeat(160),
  ].join('\r\n');
  const report = await CodeLinter.lintFile('sample.js', content);
  assert.equal(report.clean, true);
  assert.deepEqual(
    longLines(report).map(({ line, column }) => ({ line, column })),
    [{ line: 2, column: 141 }],
  );
});

test('Unicode code points do not alter existing whitespace diagnostic columns or counts', async () => {
  const prefix = '// ' + '😀'.repeat(20);
  const report = await CodeLinter.lintFile('sample.js', prefix + ' \t\n');
  assert.equal(report.clean, true);
  assert.equal(report.diagnosticCount, 1);
  assert.equal(report.omittedDiagnosticCount, 0);
  const [warning] = report.diagnostics;
  assert.equal(warning.ruleId, 'no-trailing-whitespace');
  assert.equal(warning.column, prefix.length + 1);
});
