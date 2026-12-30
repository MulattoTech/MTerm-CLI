// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { knowledgePreflight } from '../dist/orca-knowledge-preflight.js';
const exec = promisify(execFile);
const hash = (s) => createHash('sha256').update(s).digest('hex');
test('explicit preflight works and rejects integrity, version, topic and size drift', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'mterm-knowledge-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const version = '1.4.328',
    topic = 'audit.worker-result',
    rel = 'cli/1.4.328/ORCHESTRATION.md';
  async function put(rel, text) {
    const f = path.join(root, rel);
    await fs.mkdir(path.dirname(f), { recursive: true });
    await fs.writeFile(f, text);
  }
  async function fixture(summary = 'Reference only.') {
    const cards = JSON.stringify({
      version,
      topics: [{ id: topic, summary, refs: [{ path: rel, lines: '1-2' }] }],
    });
    const manifest = JSON.stringify({ 'operational/cards.json': hash(cards), [rel]: hash('source') });
    await put('operational/cards.json', cards);
    await put(rel, 'source');
    await put('cli/CURRENT', version);
    await put('PUBLIC-MANIFEST.json', manifest);
    return hash(manifest);
  }
  const pin = await fixture();
  const expected = JSON.parse(await knowledgePreflight(root, pin, version, topic));
  assert.equal(expected.guidance, 'Reference only.');
  const cli = await exec(process.execPath, [
    'bin/mterm-cli.js',
    'knowledge',
    'preflight',
    '--root',
    root,
    '--manifest-sha256',
    pin,
    '--version',
    version,
    '--topic',
    topic,
  ]);
  assert.deepEqual(JSON.parse(cli.stdout), expected);
  await assert.rejects(knowledgePreflight(root, '0'.repeat(64), version, topic), {
    code: 'KNOWLEDGE_INTEGRITY',
  });
  await assert.rejects(knowledgePreflight(root, pin, '1.4.327', topic), { code: 'KNOWLEDGE_VERSION' });
  await assert.rejects(knowledgePreflight(root, pin, version, '../private'), { code: 'USAGE' });
  await put(rel, 'tampered');
  await assert.rejects(knowledgePreflight(root, pin, version, topic), { code: 'KNOWLEDGE_INTEGRITY' });
  const largePin = await fixture('x'.repeat(1600));
  await assert.rejects(knowledgePreflight(root, largePin, version, topic), { code: 'KNOWLEDGE_LIMIT' });
});
