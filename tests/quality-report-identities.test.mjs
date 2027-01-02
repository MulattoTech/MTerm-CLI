// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { CodeLinter } from '../dist/quality/linter.js';
import { RefineEngine } from '../dist/quality/refine-pipeline.js';
import { FileService } from '../dist/files.js';

test('linter display identity does not influence language inference or diagnostic meaning', async () => {
  for (const content of ['const value = 1;  \n', 'const value = ;', undefined]) {
    const normal = await CodeLinter.lintFile('workspace/sample.js', content);
    const display = await CodeLinter.lintFile('workspace/sample.js', content, {
      displayPath: 'sample-label',
    });
    assert.deepEqual(display, {
      ...normal,
      file: 'sample-label',
      diagnostics: normal.diagnostics.map((d) => ({ ...d, file: 'sample-label' })),
    });
  }
});

test('refinement display identity does not change the existing compiler applicability or selected checks', async () => {
  const originalText = 'const value: number = 1;\n';
  const proposedContent = 'const value: number = 2;  \n';
  const options = {
    path: 'workspace/sample.ts',
    originalText,
    proposedContent,
    autoFormat: false,
    runTypeCheck: true,
  };
  const normal = await RefineEngine.run(options);
  const display = await RefineEngine.run({ ...options, displayPath: 'sample-label' });
  assert.equal(normal.ok, false);
  assert.equal(display.ok, false);
  assert.equal(display.syntaxStatus, 'passed');
  assert.equal(display.typeCheckStatus, 'unavailable');
  assert.equal(display.changed, true);
  assert.equal(display.finalContent, proposedContent);
  assert.deepEqual(display, {
    ...normal,
    path: 'sample-label',
    lintDiagnostics: normal.lintDiagnostics.map((d) => ({ ...d, file: 'sample-label' })),
    diffPreview: normal.diffPreview.replaceAll('workspace/sample.ts', 'sample-label'),
  });
  const failed = await RefineEngine.run({
    ...options,
    displayPath: 'sample-label',
    proposedContent: 'const value: number = ;',
  });
  assert.equal(failed.ok, false);
  assert.equal(failed.path, 'sample-label');
  assert.equal(failed.syntaxStatus, 'failed');
});

test('file-service lint reports share the canonical primary-root relative identity', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'mterm-report-identity-'));
  try {
    await fs.mkdir(path.join(root, 'nested'));
    const original = 'const value = 1;  \n';
    await fs.writeFile(path.join(root, 'nested', 'sample.js'), original, 'utf8');
    const service = await FileService.create(root);
    const file = 'nested/sample.js';
    const read = await service.read({ path: file });
    const report = await service.lintCheck({ path: file });
    assert.equal(report.file, read.path);
    assert.equal(report.file, file);
    assert.equal(report.clean, true);
    assert.equal(report.diagnosticCount, 1);
    assert.ok(report.diagnostics.every((d) => d.file === file));
    assert.equal(await fs.readFile(path.join(root, 'nested', 'sample.js'), 'utf8'), original);
  } finally {
    await fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('refinement uses the canonical report identity for nested diagnostics and previews', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'mterm-refine-identity-'));
  try {
    await fs.mkdir(path.join(root, 'nested'));
    const file = 'nested/sample.ts';
    const original = 'const value: number = 1;\n';
    await fs.writeFile(path.join(root, 'nested', 'sample.ts'), original, 'utf8');
    const service = await FileService.create(root, { allowWrite: true });
    const patch =
      '--- a/nested/sample.ts\n+++ b/nested/sample.ts\n@@ -1,1 +1,1 @@\n-const value: number = 1;\n+const value: number = 2;  \n';
    const report = await service.refine({ path: file, patch, autoFormat: false, runTypeCheck: true });
    assert.equal(report.ok, false);
    assert.equal(report.typeCheckStatus, 'unavailable');
    assert.equal(report.path, file);
    assert.equal(report.lintDiagnosticCount, 1);
    assert.ok(report.lintDiagnostics.every((d) => d.file === file));
    assert.equal(report.diffPreviewStatus, 'available');
    assert.ok(report.diffPreview.startsWith('--- a/nested/sample.ts\n+++ b/nested/sample.ts\n'));
    assert.equal(await fs.readFile(path.join(root, 'nested', 'sample.ts'), 'utf8'), original);
  } finally {
    await fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('dry-run patch display identity matches the read report for an authorized absolute input', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'mterm-patch-identity-'));
  try {
    const canonical = await fs.realpath(root);
    const full = path.join(canonical, 'sample.js');
    const original = 'const value = 1;\n';
    await fs.writeFile(full, original, 'utf8');
    const service = await FileService.create(canonical, { allowWrite: true });
    const patch = '--- a/sample.js\n+++ b/sample.js\n@@ -1,1 +1,1 @@\n-const value = 1;\n+const value = 2;\n';
    const report = await service.applyPatch({ path: full, patch, dryRun: true });
    assert.equal(report.ok, true);
    assert.equal(report.syntaxStatus, 'passed');
    assert.equal(report.path, 'sample.js');
    assert.equal(report.diffPreviewStatus, 'available');
    assert.ok(report.diffPreview.startsWith('--- a/sample.js\n+++ b/sample.js\n'));
    assert.equal(await fs.readFile(full, 'utf8'), original);
  } finally {
    await fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
