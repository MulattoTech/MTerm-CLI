// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createDiffPreview } from '../dist/editing/semantic-editor.js';
import { RefineEngine } from '../dist/quality/refine-pipeline.js';
import { FileService } from '../dist/files.js';

const limit = 64 * 1024;
const omitted = 'Diff preview omitted: exceeds the 65536-byte UTF-8 preview limit.';
const original = '// ordinary sample text\n'.repeat(3500);
const proposed = original.replace('ordinary', 'updated');

test('small previews retain their existing representation', () => {
  assert.equal(
    createDiffPreview('sample.js', 'const a = 1;\n', 'const a = 2;\n'),
    '--- a/sample.js\n+++ b/sample.js\n@@ -1,2 +1,2 @@\n-const a = 1;\n+const a = 2;\n ',
  );
});

test('oversized previews are omitted explicitly, not returned as incomplete patches', () => {
  assert.equal(createDiffPreview('sample.js', original, proposed), omitted);
});

test('preview limit counts UTF-8 bytes including headers and line prefixes', () => {
  const header = '--- a/sample.js\n+++ b/sample.js\n@@ -1,1 +1,1 @@\n';
  const available = limit - Buffer.byteLength(header) - 1;
  const exact = 'x'.repeat(available);
  const preview = createDiffPreview('sample.js', exact, exact);
  assert.equal(Buffer.byteLength(preview), limit);
  assert.equal(createDiffPreview('sample.js', exact + 'x', exact + 'x'), omitted);
  const unicode = 'é'.repeat(35000);
  assert.equal(createDiffPreview('sample.js', unicode, unicode), omitted);
});

test('refinement retains its content and check result when a preview is omitted', async () => {
  const report = await RefineEngine.run({
    path: 'sample.js',
    originalText: original,
    proposedContent: proposed,
    autoFormat: false,
    runLinter: false,
  });
  assert.equal(report.ok, true);
  assert.equal(report.changed, true);
  assert.equal(report.finalContent, proposed);
  assert.equal(report.diffPreview, omitted);
});

test('dry-run file patch reports an omitted preview without changing the file', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'mterm-preview-limit-'));
  try {
    const service = await FileService.create(root, { allowWrite: true });
    const file = path.join(root, 'sample.js');
    await fs.writeFile(file, original, 'utf8');
    const patch =
      '--- a/sample.js\n+++ b/sample.js\n@@ -1,1 +1,1 @@\n-// ordinary sample text\n+// updated sample text\n';
    const result = await service.applyPatch({ path: 'sample.js', patch, dryRun: true });
    assert.equal(result.ok, true);
    assert.equal(result.dryRun, true);
    assert.equal(result.hunksApplied, 1);
    assert.equal(result.diffPreview, omitted);
    assert.equal(await fs.readFile(file, 'utf8'), original);
  } finally {
    await fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
