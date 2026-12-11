// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import { CodeLinter } from '../dist/quality/linter.js';
import { CodeFormatter } from '../dist/quality/formatter.js';

const trailing = (report) =>
  report.diagnostics.filter((diagnostic) => diagnostic.ruleId === 'no-trailing-whitespace');

test('trailing whitespace warnings do not claim fixability when the formatter preserves content', async () => {
  const cases = [
    ['notes.md', 'A Markdown hard break  \nNext line'],
    ['template.js', 'const value = `first  \nsecond`;'],
    ['unsupported.js', 'const a = 1;  \r\nconst b = 2;\r'],
    ['unicode.js', 'const a = 1;\u2028const b = 2;  \n'],
    ['invalid.json', '{"unfinished":  \n'],
  ];
  for (const [name, content] of cases) {
    const format = await CodeFormatter.formatText(content, name);
    assert.equal(format.engine, 'builtin-preserve');
    assert.equal(format.formattedText, content);
    const report = await CodeLinter.lintFile(name, content);
    const warnings = trailing(report);
    assert.ok(warnings.length > 0);
    assert.ok(warnings.every((warning) => warning.fixable === false));
    assert.ok(warnings.every((warning) => warning.severity === 'warning'));
  }
});

test('supported normalization still reports trailing ASCII whitespace as fixable', async () => {
  for (const [name, content] of [
    ['sample.js', 'const a = 1;  \n'],
    ['sample.ts', 'const a: number = 1;\t\r\n'],
    ['sample.json', '{ "a": 1 }  \n'],
  ]) {
    const format = await CodeFormatter.formatText(content, name);
    assert.equal(format.engine, 'builtin-normalizer');
    assert.notEqual(format.formattedText, content);
    const report = await CodeLinter.lintFile(name, content);
    assert.equal(report.clean, true);
    assert.equal(trailing(report).length, 1);
    assert.equal(trailing(report)[0].fixable, true);
    assert.equal(trailing(await CodeLinter.lintFile(name, format.formattedText)).length, 0);
  }
});

test('trailing ASCII whitespace diagnostic locates the actual matched characters', async () => {
  const prefix = 'const value = 1;\u00a0';
  const content = prefix + ' \t\n';
  const [warning] = trailing(await CodeLinter.lintFile('sample.js', content));
  assert.ok(warning);
  assert.equal(warning.column, prefix.length + 1);
});
