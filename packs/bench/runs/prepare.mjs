// SPDX-License-Identifier: MIT
// Writes the task files of the model runs: three jobs, three arms, two rounds. Spends nothing and starts nothing.
// Arms: today (no packs), packs (the job's tools listed), handed (packs, plus the facts in the task before it starts).
// Usage: node packs/bench/runs/prepare.mjs DIST OUT_DIR
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const [, , dist, outArg] = process.argv;
const out = path.resolve(outArg);
const jobs = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'jobs.json'), 'utf8'));
const { command, args } = JSON.parse(fs.readFileSync(path.join(dist, 'clients', 'lead.mcp.json'), 'utf8'))
  .mcpServers.mterm;
const call = (pack, tool, input) =>
  execFileSync(
    command,
    [
      args[0],
      ...[
        'packs',
        'call',
        '--registry',
        path.join(path.resolve(dist), 'registry.json'),
        '--allow-exec',
        pack,
        tool,
      ],
      ...Object.entries(input).map(([k, v]) => `${k}=${v}`),
    ],
    { encoding: 'utf8', windowsHide: true, maxBuffer: 1 << 24 },
  );
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, 'none.dsh.yml'), '[]\n');
const arms = ['today', 'packs', 'handed'];
const runs = [];
for (const [job, spec] of Object.entries(jobs)) {
  const task = spec.task.join('\n');
  const facts = spec.facts.map((f) => call(...f)).join('\n');
  if (/^ERROR/.test(facts)) throw new Error(`${job}: ${facts.slice(0, 200)}`);
  for (const arm of arms) {
    const file = path.join(out, `${job}-${arm}.md`);
    const given =
      arm === 'handed'
        ? `\n\nFacts collected for you just before this task. Use them and look up only what is missing:\n\n${facts}`
        : '';
    fs.writeFileSync(file, `${task}${given}\n`);
  }
}
// Each round goes through the arms in another order, so that time of day and a warm cache favour none of them.
const orders = [
  [0, 1, 2],
  [2, 1, 0],
];
for (const [round, order] of orders.entries())
  for (const [i, job] of Object.keys(jobs).entries())
    for (const k of order) {
      const arm = arms[(k + i) % 3];
      runs.push({
        n: runs.length + 1,
        job,
        arm,
        round: round + 1,
        spec: path.join(out, `${job}-${arm}.md`),
        patch:
          arm === 'today'
            ? path.join(out, 'none.dsh.yml')
            : path.join(path.resolve(dist), 'clients', `${job}.dsh.yml`),
        checkout: jobs[job].checkout,
      });
    }
fs.writeFileSync(path.join(out, 'runs.json'), JSON.stringify(runs, null, 1) + '\n');
for (const r of runs)
  console.log(`${r.n}. ${r.job} / ${r.arm} / round ${r.round}: ${fs.statSync(r.spec).size} bytes of task`);
