// The measurement scripts were written on one PC and are published: they must parse and name no one.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const root = path.join(import.meta.dirname, '..', 'bench', 'mcp-tokens');
const files = fs
  .readdirSync(root, { recursive: true, withFileTypes: true })
  .filter((e) => e.isFile())
  .map((e) => path.join(e.parentPath, e.name));

test('measurement scripts carry no user folder, address or key', () => {
  assert.ok(files.length > 10);
  for (const file of files) {
    const text = fs.readFileSync(file, 'utf8');
    assert.doesNotMatch(text, /[\\/]Users[\\/]+(?!Public\b)[A-Za-z0-9_-]+[\\/]/, file);
    assert.doesNotMatch(text, /[A-Za-z0-9._-]+@(?!example\.)[A-Za-z0-9-]+\.(com|net|org)\b/, file);
    assert.doesNotMatch(text, /\b(sk-[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{20,})/, file);
  }
});

test('measurement scripts parse', () => {
  for (const file of files.filter((f) => f.endsWith('.mjs'))) {
    const checked = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
    assert.equal(checked.status, 0, `${file}\n${checked.stderr}`);
  }
});
