// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import { CodeFormatter } from '../dist/quality/formatter.js';

test('formatter counts consecutive leading LF newlines when selecting the predominant line ending', async () => {
  const original = '\n\n\nconst a = 1;  \r\nconst b = 2;\r\n';
  const expected = '\n\n\nconst a = 1;\nconst b = 2;\n';
  const result = await CodeFormatter.formatText(original, 'sample.js');
  assert.equal(result.engine, 'builtin-normalizer');
  assert.equal(result.formattedText, expected);
  assert.equal((await CodeFormatter.formatText(result.formattedText, 'sample.js')).formattedText, expected);
});

test('formatter retains the existing LF preference when mixed line ending counts tie', async () => {
  const original = 'const a = 1;\n\nconst b = 2;\r\nconst c = 3;\r\n';
  const result = await CodeFormatter.formatText(original, 'sample.js');
  assert.equal(result.formattedText, 'const a = 1;\n\nconst b = 2;\nconst c = 3;\n');
});

test('formatter retains a CRLF majority and consistent line endings', async () => {
  const cases = [
    ['const a = 1;  \r\n\r\nconst b = 2;\n', 'const a = 1;\r\n\r\nconst b = 2;\r\n'],
    ['const a = 1;\r\n\r\nconst b = 2;', 'const a = 1;\r\n\r\nconst b = 2;\r\n'],
    ['\n\nconst a = 1;  \n', '\n\nconst a = 1;\n'],
    ['const a = 1;  ', 'const a = 1;\n'],
  ];
  for (const [original, expected] of cases) {
    const result = await CodeFormatter.formatText(original, 'sample.js');
    assert.equal(result.formattedText, expected);
    assert.equal((await CodeFormatter.formatText(result.formattedText, 'sample.js')).formattedText, expected);
  }
});
