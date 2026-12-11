// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { RefineEngine } from '../dist/quality/refine-pipeline.js';
import { FileService } from '../dist/files.js';

const original = 'const value = 1;\n';
const patch = '--- a/sample.js\n+++ b/sample.js\n@@ -1,1 +1,1 @@\n-const value = 1;\n+const value = 2;\n';
const refine = (options = {}) =>
  RefineEngine.run({ path: 'sample.js', originalText: original, autoFormat: false, ...options });

test('dry-run patch distinguishes an unrequested syntax check from a passing check', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'mterm-syntax-report-'));
  try {
    const file = path.join(root, 'sample.js');
    await fs.writeFile(file, original, 'utf8');
    const service = await FileService.create(root, { allowWrite: true });
    const checked = await service.applyPatch({ path: 'sample.js', patch, dryRun: true });
    assert.equal(checked.ok, true);
    assert.equal(checked.syntaxValid, true);
    assert.equal(checked.syntaxStatus, 'passed');
    const unchecked = JSON.parse(
      JSON.stringify(
        await service.applyPatch({ path: 'sample.js', patch, dryRun: true, validateSyntax: false }),
      ),
    );
    assert.equal(unchecked.ok, true);
    assert.equal(unchecked.syntaxValid, null);
    assert.equal(unchecked.syntaxStatus, 'not_requested');
    assert.equal(await fs.readFile(file, 'utf8'), original);
  } finally {
    await fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('successful ordinary validated patch retains its validity observation and write outcome', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'mterm-validated-report-'));
  try {
    const file = path.join(root, 'sample.js');
    await fs.writeFile(file, original, 'utf8');
    const service = await FileService.create(root, { allowWrite: true });
    const report = await service.applyPatch({ path: 'sample.js', patch });
    assert.equal(report.ok, true);
    assert.equal(report.syntaxValid, true);
    assert.equal(report.syntaxStatus, 'passed');
    assert.equal(await fs.readFile(file, 'utf8'), 'const value = 2;\n');
  } finally {
    await fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('failed patch preparation in refinement reports syntax validation as not reached', async () => {
  for (const proposedPatch of [
    'not a unified diff',
    patch.replace('-const value = 1;', '-const value = 9;'),
  ]) {
    const result = JSON.parse(JSON.stringify(await refine({ proposedPatch })));
    assert.equal(result.ok, false);
    assert.equal(result.changed, false);
    assert.equal(result.syntaxValid, null);
    assert.equal(result.syntaxStatus, 'not_reached');
    assert.equal(result.lintStatus, 'not_reached');
    assert.ok(!result.stagesPassed.includes('pass-2:syntax-valid'));
  }
});

test('refinement distinguishes completed failed and passed syntax checks', async () => {
  const failed = await refine({ proposedContent: 'const value = ;' });
  assert.equal(failed.ok, false);
  assert.equal(failed.syntaxValid, false);
  assert.equal(failed.syntaxStatus, 'failed');
  const passed = await refine({ proposedContent: 'const value = 2;\n' });
  assert.equal(passed.ok, true);
  assert.equal(passed.syntaxValid, true);
  assert.equal(passed.syntaxStatus, 'passed');
});

test('syntax success does not override an unavailable requested compiler check', async () => {
  const result = await refine({ path: 'sample.ts', runTypeCheck: true, runLinter: false });
  assert.equal(result.ok, false);
  assert.equal(result.syntaxValid, true);
  assert.equal(result.syntaxStatus, 'passed');
  assert.equal(result.typeCheckStatus, 'unavailable');
  assert.equal(result.typeCheckClean, null);
});
