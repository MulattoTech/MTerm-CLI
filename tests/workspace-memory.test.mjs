// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { createWorkspaces } from '../dist/shared/workspace.mjs';

const temp = async () => fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'mterm-ws-')));

async function fixture(allowWrite = true) {
  const dir = await temp();
  const root = await temp();
  return { dir, root, store: await createWorkspaces({ dir, roots: [root], allowWrite }) };
}

test('a second session resumes from the first one', async () => {
  const { dir, root, store } = await fixture();
  await fs.mkdir(path.join(root, 'game', '.git', 'refs', 'heads'), { recursive: true });
  await fs.writeFile(path.join(root, 'game', '.git', 'HEAD'), 'ref: refs/heads/main\n');
  await fs.writeFile(path.join(root, 'game', '.git', 'refs', 'heads', 'main'), 'a'.repeat(40) + '\n');
  await store.workspace({ name: 'game', path: 'game' });
  await store.remember({ workspace: 'game', kind: 'decision', text: 'Use a fixed time step.' });
  await store.remember({ workspace: 'game', kind: 'todo', text: 'Add a pause menu' });
  await store.remember({ workspace: 'game', kind: 'todo', text: 'Fix the jump' });
  await store.remember({ workspace: 'game', kind: 'done', text: 'Add a pause menu' });
  await store.handoff({ workspace: 'game', done: 'Movement works.', next: 'Tune the jump.' });

  const later = await createWorkspaces({ dir, roots: [root] });
  const { briefing } = await later.workspace({ name: 'game' });
  for (const part of [
    'Git: main at aaaaaaaaaaaa',
    'Next: Tune the jump.',
    'Use a fixed time step.',
    'Fix the jump',
  ])
    assert.ok(briefing.includes(part), part);
  assert.ok(!briefing.includes('pause menu'), 'a done todo is closed');
  assert.equal((await later.recall({ workspace: 'game', query: 'JUMP' })).matches, 2);
  assert.equal((await later.workspace()).workspaces[0].name, 'game');
});

test('folders stay inside the roots and secrets are refused', async () => {
  const { root, store } = await fixture();
  await assert.rejects(store.workspace({ name: 'x', path: '..' }), { code: 'OUTSIDE_ROOT' });
  await assert.rejects(store.workspace({ name: 'x', path: await temp() }), { code: 'OUTSIDE_ROOT' });
  await assert.rejects(store.workspace({ name: '../x' }), { code: 'INVALID_ARGUMENT' });
  await store.workspace({ name: 'x', path: 'made/here' });
  assert.ok((await fs.stat(path.join(root, 'made', 'here'))).isDirectory());
  for (const text of ['password = hunter2hunter2', 'key ghp_' + 'a'.repeat(30)])
    await assert.rejects(store.remember({ workspace: 'x', text }), { code: 'SECRET_REFUSED' });
  const readOnly = await fixture(false);
  await assert.rejects(readOnly.store.workspace({ name: 'y', path: 'new' }), { code: 'WRITE_DISABLED' });
});

test('the CLI offers memory tools only with --memory-dir', async () => {
  const names = async (extra) => {
    const client = new Client({ name: 'test', version: '1' });
    const args = [path.resolve('bin/mterm-cli.js'), 'mcp', '--stdio', '--root', await temp(), ...extra];
    await client.connect(new StdioClientTransport({ command: process.execPath, args }));
    try {
      const tools = (await client.listTools()).tools.map((t) => t.name);
      if (extra.length) {
        const listed = await client.callTool({ name: 'mterm_workspace', arguments: {} });
        assert.deepEqual(listed.structuredContent, { workspaces: [] });
        const missing = await client.callTool({ name: 'mterm_recall', arguments: { workspace: 'none' } });
        assert.equal(missing.structuredContent.error.code, 'NO_WORKSPACE');
      }
      return tools;
    } finally {
      await client.close();
    }
  };
  const off = await names([]);
  const on = await names(['--memory-dir', await temp()]);
  assert.deepEqual(on.filter((n) => !off.includes(n)).sort(), [
    'mterm_handoff',
    'mterm_recall',
    'mterm_remember',
    'mterm_workspace',
  ]);
});

test('links in the memory folder are refused and only a hash is read from Git', async () => {
  const { dir, root, store } = await fixture();
  await fs.mkdir(path.join(root, 'p', '.git'), { recursive: true });
  await fs.writeFile(path.join(root, 'p', '.git', 'HEAD'), 'private words from elsewhere');
  await store.workspace({ name: 'p', path: 'p' });
  assert.ok(!(await store.workspace({ name: 'p' })).briefing.includes('private'));
  const outside = await temp();
  await fs.symlink(outside, path.join(dir, 'linked'), 'junction');
  await assert.rejects(store.workspace({ name: 'linked', path: 'p' }), { code: 'LINK_REFUSED' });
  assert.deepEqual(await fs.readdir(outside), []);
});

test('a project path may not go through a link', async () => {
  const { root, store } = await fixture();
  const outside = await temp();
  await fs.symlink(outside, path.join(root, 'way'), 'junction');
  await assert.rejects(store.workspace({ name: 'j', path: 'way' }), { code: 'LINK_REFUSED' });
  await assert.rejects(store.workspace({ name: 'j', path: 'way/new' }), { code: 'LINK_REFUSED' });
  assert.deepEqual(await fs.readdir(outside), []);
});

test('a half-written line does not swallow the next note', async () => {
  const { dir, root, store } = await fixture();
  await store.workspace({ name: 'c', path: root });
  await fs.writeFile(path.join(dir, 'c', 'notes.jsonl'), '{"at":"2027');
  await store.remember({ workspace: 'c', text: 'Still here.' });
  assert.equal((await store.recall({ workspace: 'c', query: 'still' })).matches, 1);
});
