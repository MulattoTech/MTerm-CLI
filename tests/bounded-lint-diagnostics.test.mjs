// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { CodeLinter } from '../dist/quality/linter.js';
import { RefineEngine } from '../dist/quality/refine-pipeline.js';
import { FileService } from '../dist/files.js';

const warningLines = (count) => '// ordinary comment  \n'.repeat(count);
const summarize = (report) => ({
  retained: report.diagnostics.length,
  total: report.diagnosticCount,
  omitted: report.omittedDiagnosticCount,
  clean: report.clean,
});

test('lint diagnostics have an explicit 200-entry response limit and exact totals', async () => {
  for (const count of [0, 1, 199, 200, 201, 600]) {
    const report = await CodeLinter.lintFile('fixture.js', warningLines(count));
    assert.deepEqual(summarize(report), {
      retained: Math.min(200, count),
      total: count,
      omitted: Math.max(0, count - 200),
      clean: true,
    });
    assert.ok(report.diagnostics.every((d, i) => d.line === i + 1 && d.severity === 'warning'));
  }
});

test('syntax errors remain visible and keep lint failed even when warnings exceed the limit', async () => {
  const report = await CodeLinter.lintFile('fixture.js', warningLines(600) + 'const value = ;');
  assert.deepEqual(summarize(report), { retained: 200, total: 601, omitted: 401, clean: false });
  assert.equal(report.diagnostics[0].severity, 'error');
  assert.equal(report.diagnostics[0].ruleId, 'syntax-error');
  assert.equal(report.diagnostics[1].line, 1);
});

test('every lint result reports counts including missing input', async () => {
  const report = JSON.parse(JSON.stringify(await CodeLinter.lintFile('fixture.js')));
  assert.deepEqual(summarize(report), { retained: 1, total: 1, omitted: 0, clean: false });
  assert.equal(report.diagnostics[0].ruleId, 'content-required');
});

test('refinement propagates exact observed counts and distinguishes unperformed lint checks', async () => {
  const originalText = warningLines(600);
  const options = { path: 'fixture.js', originalText, autoFormat: false };
  const report = JSON.parse(JSON.stringify(await RefineEngine.run(options)));
  assert.equal(report.ok, true);
  assert.equal(report.lintClean, true);
  assert.equal(report.lintStatus, 'passed');
  assert.equal(report.lintDiagnostics.length, 200);
  assert.equal(report.lintDiagnosticCount, 600);
  assert.equal(report.lintOmittedDiagnosticCount, 400);
  assert.equal(report.finalContent, originalText);
  const skipped = await RefineEngine.run({ ...options, runLinter: false });
  assert.equal(skipped.lintDiagnosticCount, null);
  assert.equal(skipped.lintOmittedDiagnosticCount, null);
  const unreached = await RefineEngine.run({ ...options, proposedContent: 'const value = ;' });
  assert.equal(unreached.ok, false);
  assert.equal(unreached.lintStatus, 'not_reached');
  assert.equal(unreached.lintDiagnosticCount, null);
  assert.equal(unreached.lintOmittedDiagnosticCount, null);
});

test('read-only file service returns bounded lint details without changing the file', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'mterm-lint-report-'));
  try {
    const service = await FileService.create(root);
    const file = path.join(root, 'fixture.js');
    const original = warningLines(450);
    await fs.writeFile(file, original, 'utf8');
    const report = await service.lintCheck({ path: 'fixture.js' });
    assert.deepEqual(summarize(report), { retained: 200, total: 450, omitted: 250, clean: true });
    assert.equal(await fs.readFile(file, 'utf8'), original);
  } finally {
    await fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
