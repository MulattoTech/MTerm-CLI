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

test('JSON diagnostics use stable messages rather than quoting input excerpts', () => {
  const invalid = SyntaxValidator.validate('sample-marker', 'sample.json');
  assert.equal(invalid.valid, false);
  assert.equal(invalid.language, 'json');
  assert.deepEqual(invalid.diagnostics, [
    { line: 1, column: 1, message: 'Invalid JSON syntax.', severity: 'error' },
  ]);
  const incomplete = SyntaxValidator.validate('{"count":', 'sample.json');
  assert.equal(incomplete.valid, false);
  assert.deepEqual(incomplete.diagnostics, [
    { line: 1, column: 1, message: 'Unexpected end of JSON input.', severity: 'error' },
  ]);
});

test('JSON syntax failure retains standard parser coordinates for LF and CRLF', () => {
  for (const eol of ['\n', '\r\n']) {
    const source = ['{', '  "count": 1,', '}'].join(eol);
    const result = SyntaxValidator.validate(source, 'sample.json');
    assert.equal(result.valid, false);
    assert.deepEqual(result.diagnostics, [
      { line: 3, column: 1, message: 'Invalid JSON syntax.', severity: 'error' },
    ]);
  }
});

test('lint and refinement use the private JSON diagnostic message', async () => {
  const source = 'sample-marker';
  const lint = await CodeLinter.lintFile('sample.json', source);
  assert.equal(lint.clean, false);
  assert.equal(lint.diagnosticCount, 1);
  assert.equal(lint.omittedDiagnosticCount, 0);
  assert.equal(lint.diagnostics[0].message, 'Invalid JSON syntax.');
  const report = await RefineEngine.run({
    path: 'sample.json',
    originalText: '{"count":1}',
    proposedContent: source,
    autoFormat: false,
  });
  assert.equal(report.ok, false);
  assert.equal(report.syntaxValid, false);
  assert.equal(report.lintStatus, 'not_reached');
  assert.equal(report.lintDiagnosticCount, null);
  assert.equal(report.failureReason, 'Syntax validation failed at line 1, col 1: Invalid JSON syntax.');
});

test('read-only file syntax validation reports sanitized details without changing bytes', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'mterm-json-diagnostics-'));
  try {
    const service = await FileService.create(root);
    const file = path.join(root, 'sample.json');
    const source = 'sample-marker';
    await fs.writeFile(file, source, 'utf8');
    const result = await service.validateSyntax({ path: 'sample.json' });
    assert.equal(result.valid, false);
    assert.equal(result.diagnostics[0].message, 'Invalid JSON syntax.');
    assert.equal(await fs.readFile(file, 'utf8'), source);
  } finally {
    await fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('valid JSON and non-JSON validation decisions remain unchanged', () => {
  for (const source of ['{"label":"sample-marker"}', 'null', '42', '[]']) {
    const result = SyntaxValidator.validate(source, 'sample.json');
    assert.equal(result.valid, true);
    assert.deepEqual(result.diagnostics, []);
  }
  assert.equal(SyntaxValidator.validate('const count = 1;', 'sample.js').valid, true);
  assert.equal(SyntaxValidator.validate('const count = ;', 'sample.js').valid, false);
});
