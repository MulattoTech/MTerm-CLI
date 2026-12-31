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
test('deployment gate defaults off and excludes held lanes; rollback leaves task untouched', async (t) => {
  const { knowledgeGate, prepareKnowledgeSpec } = await import('../dist/orca-knowledge-preflight.js');
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'mterm-gate-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const version = '1.4.328',
    topic = 'audit.worker-result',
    rel = 'cli/1.4.328/ORCHESTRATION.md';
  const cards = JSON.stringify({
    version,
    topics: [{ id: topic, summary: 'Reference only.', refs: [{ path: rel, lines: '1' }] }],
  });
  const lane = { [topic]: 'next-canary-only', 'workspace.retention': 'hold-performance-regression' };
  const matrix = JSON.stringify({
    schemaVersion: 1,
    version,
    production: 'hold',
    default: 'no automatic injection',
    familyTopic: { codex: lane, claude: lane, antigravity: lane, dsh: lane },
  });
  const entries = {
    'operational/cards.json': cards,
    [rel]: 'source',
    'cli/CURRENT': version,
    'operational/v2/promotion-matrix.json': matrix,
  };
  const manifest = JSON.stringify(Object.fromEntries(Object.entries(entries).map(([k, v]) => [k, hash(v)])));
  for (const [k, v] of Object.entries({ ...entries, 'PUBLIC-MANIFEST.json': manifest })) {
    const f = path.join(root, k);
    await fs.mkdir(path.dirname(f), { recursive: true });
    await fs.writeFile(f, v);
  }
  const base = {
    root,
    pin: hash(manifest),
    version,
    topic,
    family: 'codex',
    enabled: 'on',
    session: 'new',
    fast: 'off',
    mode: 'canary',
  };
  const allowed = await knowledgeGate(base);
  assert.equal(allowed.decision, 'inject');
  assert.equal(JSON.parse(allowed.packet).topic, topic);
  assert.equal(await prepareKnowledgeSpec('original task', { ...base, enabled: 'off' }), 'original task');
  assert.match(await prepareKnowledgeSpec('original task', base), /Reference only/);
  for (const patch of [
    { enabled: undefined },
    { enabled: 'off' },
    { session: 'existing' },
    { fast: 'on' },
    { mode: 'production' },
    { family: 'copilot' },
    { family: 'constructor' },
    { topic: 'workspace.retention' },
    { topic: 'mail.inspect' },
    { family: 'dsh' },
  ]) {
    const result = await knowledgeGate({ ...base, ...patch });
    assert.equal(result.decision, 'skip', JSON.stringify(patch));
    assert.equal('packet' in result, false);
  }
  const now = Date.UTC(2026, 11, 30, 23, 0);
  const dsh = {
    ...base,
    family: 'dsh',
    offpeakStart: '2026-12-30T21:00:00Z',
    offpeakEnd: '2026-12-31T01:00:00Z',
  };
  assert.equal((await knowledgeGate(dsh, now)).decision, 'inject');
  assert.equal((await knowledgeGate(dsh, Date.UTC(2026, 11, 31, 1, 0))).decision, 'skip');
  assert.equal((await knowledgeGate({ ...dsh, offpeakEnd: '2026-12-30T23:01:00Z' }, now)).decision, 'skip');
  await fs.writeFile(path.join(root, 'operational/v2/promotion-matrix.json'), '{}');
  await assert.rejects(knowledgeGate(base), { code: 'KNOWLEDGE_INTEGRITY' });
});
