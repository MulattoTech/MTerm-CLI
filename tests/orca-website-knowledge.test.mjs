// SPDX-License-Identifier: MIT
// AI-Change: 2027-01-02-orca-website-knowledge (Anthropic / Claude; self-reported)
// The captured Orca website pages are complete, unchanged since capture, and carry their licence.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';

const dir = path.resolve(import.meta.dirname, '..', 'knowledge', 'orca-website');

test('every captured page matches its recorded hash and the licence is there', async () => {
  const { pages } = JSON.parse(
    (await fs.readFile(path.join(dir, 'manifest.json'), 'utf8')).replace(/^\uFEFF/, ''),
  );
  assert.ok(pages.length > 50);
  for (const page of pages) {
    const data = await fs.readFile(path.join(dir, page.path));
    assert.equal(createHash('sha256').update(data).digest('hex'), page.sha256, page.path);
    assert.match(page.url, /^https:\/\/orca\.dev\/docs/, page.path);
  }
  assert.match(await fs.readFile(path.join(dir, 'LICENSE'), 'utf8'), /MIT License[^]*Lovecast Inc\./);
});
