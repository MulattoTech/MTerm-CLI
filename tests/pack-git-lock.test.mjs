// SPDX-License-Identifier: MIT
// AI-Change: 2027-01-02-pack-git-lock (Anthropic / Claude; self-reported)
// The code pack locks git down itself, so a checkout's own settings start nothing under any host.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const src = path.resolve(import.meta.dirname, '..', 'packs', 'src');
const exists = (file) =>
  fs.stat(file).then(
    () => true,
    () => false,
  );
const git = (dir, ...args) =>
  exec('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args]);

/** The code pack laid out the way a build lays it out, and a committed checkout for it. */
async function setup(t) {
  const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'mterm-lock-')));
  t.after(() => fs.rm(base, { recursive: true, force: true }));
  const [work, dist] = [path.join(base, 'work'), path.join(base, 'dist')];
  await fs.mkdir(work);
  await fs.mkdir(dist);
  for (const from of ['code/worker.mjs', 'code/lang.mjs', 'shared/pack.mjs', 'shared/git-lock.mjs'])
    await fs.copyFile(path.join(src, from), path.join(dist, path.basename(from))).catch(() => {});
  await exec('git', ['init', '-q', work]);
  await fs.writeFile(path.join(work, 'core.py'), 'def total():\n    return 1\n');
  await git(work, 'add', 'core.py');
  await git(work, 'commit', '-qm', 'one');
  const { version } = JSON.parse(await fs.readFile(path.join(src, 'code', 'pack.json'), 'utf8'));
  const call = async (tool, args) => {
    // Out of date on purpose: git then has to look at the content, which is when a filter runs.
    await fs.utimes(path.join(work, 'core.py'), new Date(), new Date(Date.now() + 5000));
    const child = spawn(process.execPath, [path.join(dist, 'worker.mjs')], {
      stdio: ['pipe', 'pipe', 'inherit'],
    });
    let out = '';
    child.stdout.setEncoding('utf8').on('data', (d) => (out += d));
    const request = {
      protocol: 'mterm-pack-stdio/1',
      id: 'one',
      pack: 'code',
      version,
      tool,
      arguments: args,
    };
    child.stdin.end(JSON.stringify(request) + '\n');
    await new Promise((resolve) => child.on('close', resolve));
    return JSON.parse(out).result.text.join('');
  };
  const both = async (dir = work) => [
    await call('read', { dir, want: ['total'] }),
    await call('impact', { dir, base: 'HEAD' }),
  ];
  /** A program that leaves a file behind, named the way a git setting would name it. */
  const trap = async (name) => {
    const mark = path.join(base, name + '-ran');
    const script = path.join(base, name + '.sh');
    await fs.writeFile(script, `#!/bin/sh\necho ran > '${mark.replaceAll('\\', '/')}'\ncat\n`, {
      mode: 0o755,
    });
    return { mark, command: `sh '${script.replaceAll('\\', '/')}'` };
  };
  return { base, work, call, both, trap };
}

test('a filter and a hook named by the checkout do not run, and the index stays as it was', async (t) => {
  const { base, work, both, trap } = await setup(t);
  const filter = await trap('filter');
  const hook = path.join(base, 'hook-ran');
  const hooks = path.join(base, 'hooks');
  await fs.mkdir(hooks);
  await fs.writeFile(
    path.join(hooks, 'post-index-change'),
    `#!/bin/sh\necho ran > '${hook.replaceAll('\\', '/')}'\n`,
    { mode: 0o755 },
  );
  await git(work, 'config', 'core.hooksPath', hooks.replaceAll('\\', '/'));
  await git(work, 'config', 'filter.x.clean', filter.command);
  await fs.writeFile(path.join(work, '.git', 'info', 'attributes'), '*.py filter=x\n');
  const index = await fs.readFile(path.join(work, '.git', 'index'));
  for (const answer of await both()) assert.doesNotMatch(answer, /^ERROR/);
  assert.equal(await exists(filter.mark), false, 'filter ran');
  assert.equal(await exists(hook), false, 'hook ran');
  assert.deepEqual(await fs.readFile(path.join(work, '.git', 'index')), index);
});

test('configured hooks and network includes are refused before they run', async (t) => {
  const { work, both, trap } = await setup(t);
  const { mark, command } = await trap('late');
  const file = path.join(work, '.git', 'config');
  const clean = await fs.readFile(file);
  for (const extra of [
    `[hook "h"]\n\tevent = post-index-change\n\tcommand = "${command}"\n`,
    '[include]\n\tpath = //host.invalid/share/x\n',
  ]) {
    await fs.writeFile(file, Buffer.concat([clean, Buffer.from(extra)]));
    for (const answer of await both()) assert.match(answer, /^ERROR: .*git settings/, extra);
    assert.equal(await exists(mark), false, extra);
  }
});

test('a folder of committed files cannot act as a repository', async (t) => {
  const { work, call, trap } = await setup(t);
  const { mark, command } = await trap('embedded');
  const fake = path.join(work, 'fake');
  await exec('git', ['init', '-q', '--bare', fake]);
  for (const [key, value] of [
    ['core.bare', 'false'],
    ['core.worktree', '.'],
    ['core.fsmonitor', command],
    ['filter.x.clean', command],
  ])
    await exec('git', ['--git-dir', fake, 'config', key, value]);
  assert.match(await call('read', { dir: fake, want: ['config'] }), /^ERROR/);
  assert.equal(await exists(mark), false);
});

test('a network path is refused before anything opens it', async (t) => {
  const { call } = await setup(t);
  for (const dir of ['\\\\host.invalid\\share', '//host.invalid/share']) {
    const started = Date.now();
    assert.match(await call('read', { dir, want: ['a'] }), /^ERROR: .*network/, dir);
    assert.ok(Date.now() - started < 3000, dir);
  }
});
