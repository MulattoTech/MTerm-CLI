// SPDX-License-Identifier: MIT
// AI-Change: 2027-01-01-pack-one-source (Anthropic / Claude; self-reported)
// packs/src is the only pack source. The gateway ships a generated copy, and both read with the same care.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { gatewayFiles } from '../packs/sync-gateway.mjs';
import { sameRepository } from '../packs/src/shared/github.mjs';

const exec = promisify(execFile);
const repo = path.resolve(import.meta.dirname, '..');
const copy = path.join(repo, 'manager', 'lib', 'packs');
const text = async (file) => (await fs.readFile(file, 'utf8')).replaceAll('\r\n', '\n');

test('the gateway copy is exactly what packs/src generates', async () => {
  const files = gatewayFiles();
  assert.deepEqual((await fs.readdir(copy)).sort(), [...files.keys()].sort());
  for (const [name, source] of files)
    assert.equal(
      await text(path.join(copy, name)),
      await text(source),
      `${name}: run node packs/sync-gateway.mjs`,
    );
});

/** One request to the code pack, laid out the way a build lays it out. */
async function read(dir, checkout, want) {
  for (const [from, to] of [
    ['code/worker.mjs', 'worker.mjs'],
    ['code/lang.mjs', 'lang.mjs'],
    ['shared/pack.mjs', 'pack.mjs'],
    ['shared/git-lock.mjs', 'git-lock.mjs'],
  ])
    await fs.copyFile(path.join(repo, 'packs', 'src', from), path.join(dir, to));
  const child = spawn(process.execPath, [path.join(dir, 'worker.mjs')], {
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  let out = '';
  child.stdout.setEncoding('utf8').on('data', (d) => (out += d));
  const { version } = JSON.parse(
    await fs.readFile(path.join(repo, 'packs', 'src', 'code', 'pack.json'), 'utf8'),
  );
  const request = {
    protocol: 'mterm-pack-stdio/1',
    id: 'one',
    pack: 'code',
    version,
    tool: 'read',
    arguments: { dir: checkout, want },
  };
  child.stdin.end(JSON.stringify(request) + '\n');
  await new Promise((resolve) => child.on('close', resolve));
  return JSON.parse(out).result.text.join('');
}

test('code reads only what git lists, and nothing over 32 MB', async () => {
  const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'mterm-one-')));
  try {
    const [work, dist] = [path.join(base, 'work'), path.join(base, 'dist')];
    await fs.mkdir(work);
    await fs.mkdir(dist);
    await exec('git', ['-C', work, 'init', '-q']);
    await fs.writeFile(path.join(work, '.gitignore'), '.env\n');
    await fs.writeFile(path.join(work, '.env'), 'TOKEN=IGNORED_TEXT\n');
    await fs.writeFile(path.join(work, 'huge.txt'), Buffer.alloc((32 << 20) + 1, 'a'));
    for (const want of ['.env', '.env:1-1', '.git/config'])
      assert.doesNotMatch(await read(dist, work, [want]), /IGNORED_TEXT|repositoryformatversion/, want);
    assert.match(await read(dist, work, ['huge.txt']), /larger than 32 MB/);
  } finally {
    await fs.rm(base, { recursive: true, force: true });
  }
});

test('links into another repository are dropped', () => {
  const node = (nameWithOwner) => ({ number: 1, repository: { nameWithOwner } });
  assert.deepEqual(sameRepository([node('Acme/App'), node('other/private'), { number: 2 }], 'acme/app'), [
    node('Acme/App'),
  ]);
});
