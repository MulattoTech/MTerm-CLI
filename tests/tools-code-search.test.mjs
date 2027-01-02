// SPDX-License-Identifier: MIT
import { describe, it, expect } from 'vitest';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { FileService } from '../dist/files.js';
import { searchCodebase, readFileLineRange, findSymbolDefinitions, registerCodeSearchTools } from '../dist/tools/code-search.js';

describe('Code Search & Context capability #7', () => {
  it('searches code, reads line ranges, and finds symbol definitions inside trusted root', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mterm-code-search-'));
    const root = path.join(dir, 'repo');
    await fs.mkdir(root);
    await fs.writeFile(
      path.join(root, 'sample.ts'),
      'export function computeTarget(x: number) {\n  return x * 2;\n}\n',
      'utf8',
    );

    try {
      const files = await FileService.create(root, { allowWrite: false, maxBytes: 262144 });
      const hits = await searchCodebase(files, { path: '.', query: 'computeTarget' });
      expect(hits.matches.length).toBe(1);
      expect(hits.matches[0].line).toBe(1);

      const range = await readFileLineRange(files, { path: 'sample.ts', startLine: 2, endLine: 2 });
      expect(range.lines[0].text).toContain('return x * 2;');

      const defs = await findSymbolDefinitions(files, { path: '.', symbol: 'computeTarget' });
      expect(defs.definitions.length).toBe(1);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('registers all 3 code search tools', () => {
    const names = [];
    registerCodeSearchTools({
      registerTool(name) {
        names.push(name);
      },
    }, {});
    expect(names).toEqual(['mterm_code_search', 'mterm_code_read_range', 'mterm_code_symbol_definition']);
  });
});
