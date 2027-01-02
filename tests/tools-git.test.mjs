// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { GitService } from '../dist/git.js';
import { gitLog, gitBlame, gitBranch, gitCommit, registerGitTools } from '../dist/tools/git.js';

const run = promisify(execFile);

test('gitLog, gitBlame, gitBranch, and gitCommit work inside a scoped repository', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mterm-git-tools-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  await run('git', ['init', dir]);
  await run('git', ['-C', dir, 'config', 'user.email', 'test@example.com']);
  await run('git', ['-C', dir, 'config', 'user.name', 'Test User']);
  await fs.writeFile(path.join(dir, 'hello.txt'), 'line 1\nline 2\n', 'utf8');
  const service = await GitService.create(dir);

  const committed = await gitCommit(service, { path: '.', message: 'initial commit', stageAll: true });
  assert.equal(committed.committed, true);

  const branches = await gitBranch(service, { path: '.' });
  assert.ok(branches.branches.length >= 1);

  const created = await gitBranch(service, { path: '.', create: 'feature/test-branch' });
  assert.equal(created.action, 'create');

  const logRes = await gitLog(service, { path: '.', limit: 5 });
  assert.ok(logRes.commits.some((c) => c.includes('initial commit')));

  const blameRes = await gitBlame(service, { path: '.', file: 'hello.txt', startLine: 1, endLine: 2 });
  assert.match(blameRes.blame, /line 1/);
});

test('registerGitTools registers log, blame, branch and write tools when allowed', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mterm-git-reg-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  await run('git', ['init', dir]);
  const service = await GitService.create(dir);
  const registered = [];
  registerGitTools(
    {
      registerTool(name, cfg, handler) {
        registered.push({ name, cfg, handler });
      },
    },
    service,
    true,
  );
  assert.deepEqual(
    registered.map((r) => r.name),
    ['mterm_git_log', 'mterm_git_blame', 'mterm_git_branch', 'mterm_git_commit', 'mterm_git_sync'],
  );
});
