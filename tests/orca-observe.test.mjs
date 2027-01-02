// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../src/orca-observe.ts', import.meta.url), 'utf8');

test('Orca Observe exposes only the supported read-only command mapping', () => {
  assert.match(source, /orca_health: \['status'\]/);
  assert.match(source, /orca_workers_list: \['orchestration', 'worker-list'\]/);
  assert.match(source, /orca_tasks_list: \['orchestration', 'task-list'\]/);
  assert.match(source, /orca_inbox_peek: \['orchestration', 'check'\]/);
  assert.match(source, /orca_gate_list: \['orchestration', 'gate-list'\]/);
  assert.doesNotMatch(source, /\['orchestration', '(?:dispatch|reply|gate-resolve|worker-start)'\]/);
});

test('Orca Observe runs argument-array commands without shell or runtime startup', () => {
  assert.match(source, /shell: false/);
  assert.match(source, /maxBuffer: MAX_OUTPUT/);
  assert.match(source, /result\.stdout/);
  assert.match(source, /result\.push\('--peek'\)/);
  assert.doesNotMatch(source, /exec\(/);
  assert.doesNotMatch(source, /'open'|'serve'/);
});
