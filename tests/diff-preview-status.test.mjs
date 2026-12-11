// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createDiffPreview } from '../dist/editing/semantic-editor.js';
import { RefineEngine } from '../dist/quality/refine-pipeline.js';
import { FileService } from '../dist/files.js';

const lineEndingNotice = 'Diff preview omitted: only LF/CRLF line endings changed.';
const limitNotice = 'Diff preview omitted: exceeds the 65536-byte UTF-8 preview limit.';
const refine = (originalText, proposedContent) =>
  RefineEngine.run({
    path: 'sample.js',
    originalText,
    proposedContent,
    autoFormat: false,
    runLinter: false,
  });

test('display previews acknowledge changes that are solely LF/CRLF separators', () => {
  const lf = 'const a = 1;\n\nconst b = 2;\n';
  const crlf = lf.replaceAll('\n', '\r\n');
  const mixed = 'const a = 1;\r\n\nconst b = 2;\r\n';
  for (const [oldText, newText] of [
    [lf, crlf],
    [crlf, lf],
    [mixed, lf],
  ]) {
    assert.equal(createDiffPreview('sample.js', oldText, newText), lineEndingNotice);
  }
});

test('refinement reports line-ending-only changes without changing its content or check outcome', async () => {
  const original = 'const a = 1;\r\n';
  const proposed = 'const a = 1;\n';
  const report = await refine(original, proposed);
  assert.equal(report.ok, true);
  assert.equal(report.changed, true);
  assert.equal(report.finalContent, proposed);
  assert.equal(report.diffPreview, lineEndingNotice);
  assert.equal(report.diffPreviewStatus, 'line_endings_only');
});

test('ordinary changed content retains the existing display text and an explicit available status', async () => {
  const original = 'const a = 1;\n';
  const proposed = 'const a = 2;\n';
  const report = await refine(original, proposed);
  assert.equal(report.diffPreview, createDiffPreview('sample.js', original, proposed));
  assert.match(report.diffPreview, /-const a = 1;\n\+const a = 2;/);
  assert.equal(report.diffPreviewStatus, 'available');
});

test('oversized refinement previews retain their existing omission text and structured status', async () => {
  const original = '// ordinary sample text\n'.repeat(3500);
  const proposed = original.replace('ordinary', 'updated');
  const report = await refine(original, proposed);
  assert.equal(report.ok, true);
  assert.equal(report.changed, true);
  assert.equal(report.finalContent, proposed);
  assert.equal(report.diffPreview, limitNotice);
  assert.equal(report.diffPreviewStatus, 'omitted_limit');
});

test('unchanged or rejected refinement does not claim a generated preview', async () => {
  const original = 'const a = 1;\n';
  const unchanged = await refine(original, original);
  const rejected = await refine(original, 'const a = ;');
  assert.equal(unchanged.ok, true);
  assert.equal(unchanged.changed, false);
  assert.equal(rejected.ok, false);
  for (const report of [unchanged, rejected]) {
    assert.equal(report.diffPreview, undefined);
    assert.equal(report.diffPreviewStatus, undefined);
  }
});

test('dry-run reports expose the preview status without writing file content', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'mterm-preview-status-'));
  try {
    const service = await FileService.create(root, { allowWrite: true });
    const patch =
      '--- a/sample.js\n+++ b/sample.js\n@@ -1,1 +1,1 @@\n-// ordinary sample text\n+// updated sample text\n';
    const file = path.join(root, 'sample.js');
    for (const [count, status] of [
      [1, 'available'],
      [3500, 'omitted_limit'],
    ]) {
      const original = '// ordinary sample text\n'.repeat(count);
      await fs.writeFile(file, original, 'utf8');
      const report = await service.applyPatch({ path: 'sample.js', patch, dryRun: true });
      assert.equal(report.ok, true);
      assert.equal(report.dryRun, true);
      assert.equal(report.diffPreviewStatus, status);
      assert.equal(
        report.diffPreview,
        createDiffPreview('sample.js', original, original.replace('ordinary', 'updated')),
      );
      assert.equal(await fs.readFile(file, 'utf8'), original);
    }
  } finally {
    await fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
