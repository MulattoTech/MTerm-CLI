// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { executeLocalTool, isLocalTool, localTools } from '../lib/local-tools.mjs';
import { checkToolPolicy } from '../lib/policy.mjs';

const temp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mterm-local-')));

test('all features are off unless the configuration turns them on', () => {
  assert.deepEqual(localTools({}), []);
  assert.equal(isLocalTool({ computer: { enabled: false, windows: ['*'] } }, 'mterm_computer_act'), false);
  const names = localTools({ workspace: { enabled: true }, computer: { enabled: true } }).map(t => t.name);
  assert.deepEqual(names, ['mterm_workspace', 'mterm_remember', 'mterm_recall', 'mterm_handoff',
    'mterm_tactics', 'mterm_computer_look', 'mterm_computer_act']);
});

test('a web chat can open a workspace and resume it', async () => {
  const root = temp();
  const config = { workspace: { enabled: true, dir: temp(), roots: [root] } };
  const call = (name, args) => executeLocalTool(config, name, args);
  await call('mterm_workspace', { name: 'web', path: 'project' });
  await call('mterm_handoff', { workspace: 'web', done: 'Set up.', next: 'Build.' });
  assert.match((await call('mterm_workspace', { name: 'web' })).content[0].text, /Next: Build\./);
  const refused = await call('mterm_workspace', { name: 'web', path: temp() });
  assert.equal(refused.isError, true);
  assert.match(refused.content[0].text, /^OUTSIDE_ROOT/);
});

test('read-only mode allows searching memory but not control or saving', () => {
  const policy = { enabled: true, readOnly: true, maxInflight: 2 };
  const allowed = name => checkToolPolicy(policy, name, {}, {});
  assert.equal(allowed('mterm_recall'), null);
  assert.equal(allowed('mterm_tactics'), null);
  for (const name of ['mterm_computer_act', 'mterm_computer_look', 'mterm_remember', 'mterm_handoff'])
    assert.equal(allowed(name).code, -32011, name);
});
