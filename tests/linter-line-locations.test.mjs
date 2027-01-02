// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import { CodeLinter } from '../dist/quality/linter.js';

const whitespace = (report) =>
  report.diagnostics
    .filter((d) => d.ruleId === 'no-trailing-whitespace')
    .map(({ line, column, fixable }) => ({ line, column, fixable }));

test('JavaScript and TypeScript whitespace coordinates honor ECMAScript line terminators', async () => {
  for (const [name, first, second, third] of [
    ['sample.js', 'const a = 1;', 'const b = 2;', 'const c = 3;'],
    ['sample.ts', 'const a: number = 1;', 'const b: number = 2;', 'const c: number = 3;'],
  ]) {
    for (const sep of ['\r', '\u2028', '\u2029']) {
      const report = await CodeLinter.lintFile(name, first + '  ' + sep + second + '\t' + sep + third);
      assert.equal(report.clean, true);
      assert.deepEqual(whitespace(report), [
        { line: 1, column: first.length + 1, fixable: false },
        { line: 2, column: second.length + 1, fixable: false },
      ]);
    }
  }
});

test('short JavaScript lines separated by other ECMAScript line terminators are not counted as one long line', async () => {
  const lines = Array.from({ length: 5 }, (_, i) => 'const value' + i + ' = "' + 'x'.repeat(35) + '";');
  for (const sep of ['\r', '\u2028', '\u2029']) {
    const report = await CodeLinter.lintFile('sample.js', lines.join(sep));
    assert.equal(report.clean, true);
    assert.equal(
      report.diagnostics.some((d) => d.ruleId === 'max-line-length'),
      false,
    );
  }
});

test('LF and CRLF diagnostics preserve existing coordinates and fixability', async () => {
  for (const sep of ['\n', '\r\n']) {
    const first = 'const a = 1;';
    const report = await CodeLinter.lintFile('sample.js', sep + first + '  ' + sep + 'const b = 2;');
    assert.deepEqual(whitespace(report), [{ line: 2, column: first.length + 1, fixable: true }]);
  }
});

test('unsupported JSON syntax and non-ECMAScript language handling remain conservative', async () => {
  const report = await CodeLinter.lintFile('notes.md', 'A hard break  \nNext line');
  assert.equal(report.clean, false);
  assert.deepEqual(whitespace(report), [{ line: 1, column: 13, fixable: false }]);
  assert.equal((await CodeLinter.lintFile('broken.json', '{"x":')).clean, false);
});
