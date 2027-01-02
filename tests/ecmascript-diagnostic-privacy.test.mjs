// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { SyntaxValidator } from '../dist/editing/syntax-validator.js';
import { CodeLinter } from '../dist/quality/linter.js';
import { RefineEngine } from '../dist/quality/refine-pipeline.js';
import { FileService } from '../dist/files.js';

const cases = [
  ['sample.js', 'const sampleMarker = 1;\nconst sampleMarker = 2;', 'Invalid JavaScript syntax.'],
  [
    'sample.ts',
    'const sampleMarker: number = 1;\nconst sampleMarker: number = 2;',
    'Invalid TypeScript syntax.',
  ],
];

test('JS and TS syntax diagnostics omit source identifiers and preserve parser coordinates', () => {
  for (const [file, source, message] of cases) {
    const result = SyntaxValidator.validate(source, file);
    assert.equal(result.valid, false);
    assert.deepEqual(result.diagnostics, [{ line: 2, column: 7, message, severity: 'error' }]);
    assert.ok(!JSON.stringify(result.diagnostics).includes('sampleMarker'));
  }
});

test('unsupported TypeScript retains a distinct non-executing parser limitation', () => {
  const unsupported = SyntaxValidator.validate('enum SampleMarker { First }', 'sample.ts');
  assert.equal(unsupported.valid, false);
  assert.deepEqual(unsupported.diagnostics, [
    {
      line: 1,
      column: 1,
      message: 'TypeScript syntax is not supported by the built-in strip-only parser.',
      severity: 'error',
    },
  ]);
  const invalid = SyntaxValidator.validate('const sampleMarker: number = ;', 'sample.ts');
  assert.equal(invalid.valid, false);
  assert.equal(invalid.diagnostics[0].message, 'Invalid TypeScript syntax.');
});

test('JSX and TSX remain unsupported and ordinary JS/TS validation decisions are unchanged', () => {
  for (const file of ['sample.jsx', 'sample.tsx']) {
    const result = SyntaxValidator.validate('const sampleMarker = <div />;', file);
    assert.equal(result.valid, false);
    assert.equal(
      result.diagnostics[0].message,
      'TSX/JSX syntax validation is not supported by the built-in parser.',
    );
  }
  assert.equal(SyntaxValidator.validate('const value = 1;', 'sample.js').valid, true);
  assert.equal(SyntaxValidator.validate('const value: number = 1;', 'sample.ts').valid, true);
  assert.equal(SyntaxValidator.validate('const value = ;', 'sample.js').valid, false);
  assert.equal(SyntaxValidator.validate('{"value":1}', 'sample.json').valid, true);
});

test('lint and refinement expose stable JS/TS messages without changing check outcomes', async () => {
  for (const [file, source, message] of cases) {
    const lint = await CodeLinter.lintFile(file, source);
    assert.equal(lint.clean, false);
    assert.equal(lint.diagnosticCount, 1);
    assert.equal(lint.omittedDiagnosticCount, 0);
    assert.equal(lint.diagnostics[0].message, message);
    const report = await RefineEngine.run({
      path: file,
      originalText: 'const value = 1;',
      proposedContent: source,
      autoFormat: false,
    });
    assert.equal(report.ok, false);
    assert.equal(report.syntaxValid, false);
    assert.equal(report.lintStatus, 'not_reached');
    assert.equal(report.failureReason, 'Syntax validation failed at line 2, col 7: ' + message);
  }
});

test('read-only file validation preserves file bytes and does not echo source identifiers in diagnostics', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'mterm-syntax-privacy-'));
  try {
    const service = await FileService.create(root);
    for (const [file, source, message] of cases) {
      const full = path.join(root, file);
      await fs.writeFile(full, source, 'utf8');
      const result = await service.validateSyntax({ path: file });
      assert.equal(result.valid, false);
      assert.equal(result.diagnostics[0].message, message);
      assert.equal(await fs.readFile(full, 'utf8'), source);
    }
  } finally {
    await fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
