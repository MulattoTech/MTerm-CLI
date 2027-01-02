// SPDX-License-Identifier: MIT
// Orca pack answers beside what an agent reads today for the same need, in the form count-tokens.py takes.
// Usage: node packs/bench/orca-compare.mjs DIST CORPUS_CLI_VERSION_DIR OUT_DIR
import fs from 'node:fs';
import path from 'node:path';
import { direct } from './direct.mjs';
const [, , dist, cli, out] = process.argv;
fs.mkdirSync(out, { recursive: true });
const help = (c) =>
  ['help', 'supplement']
    .map((d) => path.join(cli, d, c.replaceAll(' ', '__') + '.txt'))
    .filter(fs.existsSync)
    .map((f) => fs.readFileSync(f, 'utf8'))[0];
const guide = fs.readFileSync(path.join(cli, 'guides', 'orchestration', 'full.md'), 'utf8');
// need, question for the pack, the one right command (today's best case: the agent already knows which)
const ONE = [
  ['report done', 'report my task is done', 'orchestration send'],
  ['ask the coordinator', 'ask my coordinator a question', 'orchestration ask'],
  ['start a worker', 'start a worker in a new worktree', 'orchestration worker-start'],
  ['look at workers', 'list all active workers in a run', 'orchestration worker-list'],
  ['peek at mail', 'see unread mail without marking it handled', 'orchestration check'],
  ['retry a lost worker', 'worker lost, may I retry', 'orchestration worker-show'],
  ['release a worker', 'release a finished worker', 'orchestration worker-release'],
  ['known command', 'orchestration worker-read', 'orchestration worker-read'],
  ['known long command', 'orchestration send', 'orchestration send'],
  ['known short command', 'worktree current', 'worktree current'],
  ['bot item show', 'orca bot item show', 'bot item show'],
];
const rows = [];
const put = (name, text) => (fs.writeFileSync(path.join(out, name), text), name);
const row = (group, name, today, r) => {
  const id = `orca-${rows.length}`;
  rows.push({
    group,
    name,
    today: Object.fromEntries(
      Object.entries(today).map(([k, [calls, text]], i) => [
        k,
        { calls, ms: 0, file: put(`${id}-t${i}.txt`, text) },
      ]),
    ),
    pack: { calls: 1, ms: r.ms, file: put(`${id}-p.txt`, r.text), wire: put(`${id}-w.txt`, r.wire) },
  });
};
await Promise.all(
  ONE.map(async ([name, q, command]) => {
    const text = help(command);
    if (!text) throw new Error(`no captured help for ${command}`);
    row(
      'orca one fact',
      name,
      { 'right --help': [1, text], 'guide in full': [1, guide] },
      await direct(dist, 'orca', 'help', { q }),
    );
  }),
);
const worker = ['orchestration send', 'orchestration ask'].map(help).join('\n');
const lead = [
  'worker-start',
  'worker-list',
  'worker-show',
  'worker-read',
  'send',
  'inbox',
  'reply',
  'worker-release',
]
  .map((c) => help(`orchestration ${c}`))
  .join('\n');
row(
  'orca before start',
  'worker',
  { 'two --help': [2, worker], 'guide in full': [1, guide] },
  await direct(dist, 'orca', 'help', { q: 'brief build' }),
);
row(
  'orca before start',
  'lead',
  { 'eight --help': [8, lead], 'guide in full': [1, guide] },
  await direct(dist, 'orca', 'help', { q: 'brief lead' }),
);
fs.writeFileSync(path.join(out, 'index-orca.json'), JSON.stringify(rows, null, 1));
