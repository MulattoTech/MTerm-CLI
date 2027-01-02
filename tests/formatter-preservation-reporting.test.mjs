// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { FileService } from '../dist/files.js';
import { RefineEngine } from '../dist/quality/refine-pipeline.js';

test('formatFile reports preservation rather than formatting for unsupported or unsafe normalization', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'mterm-format-preserve-'));
  try {
    const service = await FileService.create(root, { allowWrite: true });
    for (const [name, original] of [
      ['notes.md', 'Line with meaningful trailing spaces  \nNext line'],
      ['template.js', 'const value = `literal  `;'],
      ['invalid.json', '{"unfinished":'],
    ]) {
      const file = path.join(root, name);
      await fs.writeFile(file, original, 'utf8');
      for (const write of [false, true]) {
        const result = await service.formatFile({ path: name, write });
        assert.equal(result.engine, 'builtin-preserve');
        assert.equal(result.formatted, false);
        assert.equal(result.changed, false);
        assert.equal(result.formattedBytes, Buffer.byteLength(original, 'utf8'));
        assert.equal(await fs.readFile(file, 'utf8'), original);
      }
    }
  } finally {
    await fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('formatFile retains normalization and preview behavior for supported text', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'mterm-format-normalize-'));
  try {
    const service = await FileService.create(root, { allowWrite: true });
    const name = 'sample.js';
    const file = path.join(root, name);
    const original = 'const value = 1;  ';
    const normalized = 'const value = 1;\n';
    await fs.writeFile(file, original, 'utf8');
    const preview = await service.formatFile({ path: name, write: false });
    assert.equal(preview.formatted, true);
    assert.equal(preview.changed, true);
    assert.equal(await fs.readFile(file, 'utf8'), original);
    const result = await service.formatFile({ path: name, write: true });
    assert.equal(result.formatted, true);
    assert.equal(result.changed, true);
    assert.equal(await fs.readFile(file, 'utf8'), normalized);
    const unchanged = await service.formatFile({ path: name, write: true });
    assert.equal(unchanged.formatted, true);
    assert.equal(unchanged.changed, false);
  } finally {
    await fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('refinement records preservation distinctly from actual normalization', async () => {
  const original = 'const value = `literal  `;';
  const result = await RefineEngine.run({
    path: 'template.js',
    originalText: original,
    autoFormat: true,
    runLinter: false,
  });
  assert.equal(result.ok, true);
  assert.equal(result.changed, false);
  assert.equal(result.finalContent, original);
  assert.ok(result.stagesPassed.includes('pass-3:format-preserved'));
  assert.ok(!result.stagesPassed.some((stage) => stage.startsWith('pass-3:formatted-via-')));
  const normalized = await RefineEngine.run({
    path: 'sample.js',
    originalText: 'const value = 1;  ',
    autoFormat: true,
    runLinter: false,
  });
  assert.equal(normalized.ok, true);
  assert.ok(normalized.stagesPassed.includes('pass-3:formatted-via-builtin-normalizer'));
});
