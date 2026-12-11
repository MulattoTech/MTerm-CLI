// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { CodeFormatter } from '../dist/quality/formatter.js';
import { FileService } from '../dist/files.js';

test('formatter preserves files containing standalone CR separators', async () => {
  for (const [name, original] of [
    ['sample.js', 'const a = 1;\rconst b = 2;\r'],
    ['sample.ts', 'const a: number = 1;\r\nconst b = 2;\r'],
    ['sample.json', '{\r  "a": 1\r}'],
  ]) {
    const result = await CodeFormatter.formatText(original, name);
    assert.equal(result.engine, 'builtin-preserve');
    assert.equal(result.formattedText, original);
  }
});

test('formatter preserves Unicode line separators outside its LF and CRLF normalization contract', async () => {
  for (const separator of ['\u2028', '\u2029']) {
    const original = 'const a = 1;' + separator + 'const b = 2;' + separator;
    const result = await CodeFormatter.formatText(original, 'sample.js');
    assert.equal(result.engine, 'builtin-preserve');
    assert.equal(result.formattedText, original);
  }
});

test('formatFile preserves unsupported line separator bytes in preview and write requests', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'mterm-line-separators-'));
  try {
    const service = await FileService.create(root, { allowWrite: true });
    const name = 'sample.js';
    const file = path.join(root, name);
    const original = 'const a = 1;\rconst b = 2;\r';
    await fs.writeFile(file, original, 'utf8');
    for (const write of [false, true]) {
      const result = await service.formatFile({ path: name, write });
      assert.equal(result.formatted, false);
      assert.equal(result.changed, false);
      assert.equal(result.engine, 'builtin-preserve');
      assert.equal(result.formattedBytes, Buffer.byteLength(original, 'utf8'));
      assert.equal(await fs.readFile(file, 'utf8'), original);
    }
  } finally {
    await fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('ordinary LF and CRLF normalization remains available', async () => {
  for (const eol of ['\n', '\r\n']) {
    const original = 'const a = 1;  ' + eol + 'const b = 2;';
    const result = await CodeFormatter.formatText(original, 'sample.js');
    assert.equal(result.engine, 'builtin-normalizer');
    assert.equal(result.formattedText, 'const a = 1;' + eol + 'const b = 2;' + eol);
  }
});
