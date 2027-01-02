// SPDX-License-Identifier: MIT
// Writes the task files of the model runs: three jobs, three arms, three rounds. Spends nothing and starts nothing.
// Arms: today (no packs), listed (the job's packs), named (the same, and the task names the tool to start with).
// It also writes each job's task with the packs' facts in it (handed), for anyone who wants to run that as well.
// Usage: node packs/bench/runs/prepare.mjs DIST OUT_DIR [JOBS_FILE]   (default jobs.json; code-jobs.json is for the code pack)
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const [, , dist, outArg, jobsArg] = process.argv;
const out = path.resolve(outArg);
const jobs = JSON.parse(fs.readFileSync(jobsArg ?? path.join(import.meta.dirname, 'jobs.json'), 'utf8'));
const clients = path.join(dist, 'clients');
const anyClient = fs.readdirSync(clients).find((f) => f.endsWith('.mcp.json'));
const { command, args } = JSON.parse(fs.readFileSync(path.join(clients, anyClient), 'utf8')).mcpServers.mterm;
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
fs.writeFileSync(path.join(out, 'jobs.json'), JSON.stringify(jobs, null, 1) + '\n');
const arms = ['today', 'listed', 'named'];
const runs = [];
for (const [job, spec] of Object.entries(jobs)) {
  const task = spec.task.join('\n');
  const facts = (spec.facts ?? []).map((f) => call(...f)).join('\n');
  if (/^ERROR/.test(facts)) throw new Error(`${job}: ${facts.slice(0, 200)}`);
  for (const arm of [...arms, ...(facts ? ['handed'] : [])]) {
    const file = path.join(out, `${job}-${arm}.md`);
    const given =
      arm === 'handed'
        ? `\n\nFacts collected for you just before this task. Use them and look up only what is missing:\n\n${facts}`
        : arm === 'named'
          ? `\nStart with the tool mterm_pack_${spec.start}.`
          : '';
    fs.writeFileSync(file, `${task}${given}\n`);
  }
}
// Each round starts with another arm, so that time of day and a warm cache favour none of them.
const orders = [
  [0, 1, 2],
  [1, 2, 0],
  [2, 0, 1],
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
            : path.join(path.resolve(dist), 'clients', `${jobs[job].client ?? job}.dsh.yml`),
        checkout: jobs[job].checkout,
      });
    }
fs.writeFileSync(path.join(out, 'runs.json'), JSON.stringify(runs, null, 1) + '\n');
for (const r of runs)
  console.log(`${r.n}. ${r.job} / ${r.arm} / round ${r.round}: ${fs.statSync(r.spec).size} bytes of task`);
