// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { FileService } from '../dist/files.js';
import { editTextFile, globFiles, registerFilesystemTools } from '../dist/tools/filesystem.js';

async function makeTempRoot(t, allowWrite = true) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mterm-fs-tool-'));
  const root = path.join(dir, 'workspace');
  await fs.mkdir(root);
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const files = await FileService.create(root, { allowWrite, maxBytes: 262144 });
  return { root, files };
}

test('editTextFile replaces exact matches and rejects count mismatches', async (t) => {
  const { root, files } = await makeTempRoot(t, true);
  await fs.writeFile(path.join(root, 'note.txt'), 'alpha one\nalpha two\n', 'utf8');

  await assert.rejects(
    editTextFile(files, { path: 'note.txt', oldText: 'alpha', newText: 'beta', expectedReplacements: 1 }),
    (err) => err?.code === 'EDIT_MISMATCH',
  );

  const edited = await editTextFile(files, {
    path: 'note.txt',
    oldText: 'alpha two',
    newText: 'beta two',
    expectedReplacements: 1,
  });
  assert.equal(edited.replacements, 1);
  assert.match(edited.version, /^[a-f0-9]{64}$/);
  assert.equal(await fs.readFile(path.join(root, 'note.txt'), 'utf8'), 'alpha one\nbeta two\n');
});

test('globFiles finds matching files within root and respects limits', async (t) => {
  const { root, files } = await makeTempRoot(t, false);
  await fs.mkdir(path.join(root, 'sub'));
  await fs.writeFile(path.join(root, 'sub', 'sample.ts'), 'export const x = 1;\n', 'utf8');
  await fs.writeFile(path.join(root, 'sub', 'sample.json'), '{}\n', 'utf8');

  const res = await globFiles(files, { path: '.', pattern: '*.ts', maxResults: 10 });
  assert.equal(res.matches.length, 1);
  assert.equal(res.matches[0].path, 'sub/sample.ts');
  assert.equal(res.truncated, false);
});

test('registerFilesystemTools registers read, info, glob, search and write/edit tools when allowed', async (t) => {
  const { files } = await makeTempRoot(t, true);
  const registered = [];
  const fakeServer = {
    registerTool(name, cfg, handler) {
      registered.push({ name, cfg, handler });
    },
  };
  registerFilesystemTools(fakeServer, files);
  const names = registered.map((r) => r.name);
  assert.deepEqual(names, [
    'mterm_fs_read',
    'mterm_fs_info',
    'mterm_fs_glob',
    'mterm_fs_search',
    'mterm_fs_write',
    'mterm_fs_edit',
  ]);
});
