// SPDX-License-Identifier: MIT
// AI-Change: 2027-01-01-bench-deepseek-runners (Anthropic / Claude; self-reported)
// Writes the runs that compare no MTerm tools with all five packs behind the router. Spends nothing.
// A job marked "finder" gets only the routed setup, with UPSTREAM behind the finder.
// Give UPSTREAM a short list of tools: the finder runs them outside the harness's sandbox.
// Make each checkout first, at OUT_DIR/checkouts/JOB.
// Usage: node packs/bench/runs/prepare-router.mjs DIST OUT_DIR [JOBS_FILE] [UPSTREAM]
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const [, , distArg, outArg, jobsArg, upstreamArg] = process.argv;
const [dist, out] = [path.resolve(distArg), path.resolve(outArg)];
const jobs = JSON.parse(
  fs.readFileSync(jobsArg ?? path.join(import.meta.dirname, 'router-jobs.json'), 'utf8'),
);
const cli = path.resolve(import.meta.dirname, '..', '..', '..', 'bin', 'mterm-cli.js');
const PACKS = ['test-logs', 'pr-review', 'orca', 'code', 'github'];
const save = (file, text) => fs.writeFileSync(path.join(out, file), text);
const args = [
  cli,
  ...['mcp', '--stdio', '--packs-only', '--root', dist],
  ...['--pack-registry', path.join(dist, 'registry.json'), '--allow-exec'],
  ...PACKS.flatMap((p) => ['--allow-pack', p]),
  '--router',
  ...(upstreamArg ? ['--upstream', path.resolve(upstreamArg)] : []),
];
const quote = JSON.stringify;
fs.mkdirSync(out, { recursive: true });
save('none.yml', '[]\n');
save(
  'routed.yml',
  `- insert:\n    - id: mcp-mterm\n      name: '@deepseek-ai/dsh-mcp-client'\n      config:\n        serverName: mterm\n        transport: stdio\n        command: ${quote(process.execPath)}\n        args: [${args.map((a) => quote(a)).join(', ')}]\n`,
);
const keys = {};
for (const [name, job] of Object.entries(jobs)) {
  const dir = path.join(out, 'checkouts', name);
  const git = (...a) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8' }).trim();
  const head = git('rev-parse', 'HEAD');
  if (!head.startsWith(job.checkout ?? head)) throw new Error(`${name}: the checkout is at another commit`);
  if (job.finder && !upstreamArg) throw new Error(`${name}: this job needs an UPSTREAM file`);
  const task = job.task.join('\n') + '\n';
  save(`${name}-none.md`, task);
  const repo = /\b([\w-]+\/[\w-]+)\b/.exec(job.task[0])?.[1];
  const route = execFileSync(
    process.execPath,
    [
      cli,
      ...['packs', 'route', '--packs', PACKS.join(','), '--dir', dir.replaceAll('\\', '/')],
      ...(repo ? ['--repo', repo] : []),
      path.join(out, `${name}-none.md`),
    ],
    { encoding: 'utf8', windowsHide: true },
  ).trim();
  // A finder job is about the larger server: no line about the packs, which would only distract.
  save(`${name}-routed.md`, job.finder ? task : `${route}\n\n${task}`);
  keys[name] = { key: job.key, checkout: head };
}
save('jobs.json', JSON.stringify(keys, null, 1) + '\n');
// Each pair back to back, the first side changing, so that neither side always gets the warm cache.
const runs = [];
for (const round of [1, 2])
  for (const [i, [job, spec]] of Object.entries(jobs).entries())
    for (const arm of spec.finder ? ['routed'] : (i + round) % 2 ? ['none', 'routed'] : ['routed', 'none'])
      runs.push({
        n: runs.length + 1,
        job,
        arm,
        round,
        spec: path.join(out, `${job}-${arm}.md`),
        patch: path.join(out, `${arm}.yml`),
        checkout: keys[job].checkout,
      });
save('runs.json', JSON.stringify(runs, null, 1) + '\n');
console.log(runs.map((r) => `${r.n} ${r.job}/${r.arm}`).join(' | '));
