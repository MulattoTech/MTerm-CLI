// SPDX-License-Identifier: MIT
// AI-Change: 2027-01-01-bench-deepseek-runners (Anthropic / Claude; self-reported)
// Runs prepared DeepSeek chats one at a time through acp.mjs and collects each. Each run starts a paid model.
// Each job has its own checkout, OUT_DIR/checkouts/JOB. A file OUT_DIR/halt ends the series before the next run.
// Usage: node packs/bench/runs/acp-series.mjs OUT_DIR DSH_JS MAX_DOLLARS N [N ...]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';

const [, , outArg, dsh, cap, ...numbers] = process.argv;
const out = path.resolve(outArg);
const runs = JSON.parse(fs.readFileSync(path.join(out, 'runs.json'), 'utf8'));
const log = path.join(out, 'results.jsonl');
const rows = () =>
  fs.existsSync(log)
    ? fs
        .readFileSync(log, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((l) => JSON.parse(l))
    : [];
const minimum = Number(process.env.MIN_FREE_GB ?? 15);
const sessions = process.env.DSH_HOME ? [path.join(process.env.DSH_HOME, 'sessions')] : [];

for (const n of numbers.map(Number)) {
  const run = runs.find((r) => r.n === n);
  if (!run || rows().some((r) => r.n === n))
    throw new Error(`Run ${n} does not exist or is already collected.`);
  const dir = path.join(out, 'checkouts', run.job);
  const git = (...args) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' }).trim();
  const spent = rows().reduce((sum, r) => sum + r.dollars, 0);
  if (fs.existsSync(path.join(out, 'halt'))) throw new Error('Stopped: a halt file is present.');
  if (spent >= Number(cap)) throw new Error(`Stopped: $${spent.toFixed(3)} spent, the cap is $${cap}.`);
  if (os.freemem() / 2 ** 30 < minimum) throw new Error(`Stopped: less than ${minimum} GB of memory free.`);
  if (git('status', '--porcelain')) throw new Error('Stopped: the checkout is not clean.');
  if (!git('rev-parse', 'HEAD').startsWith(run.checkout))
    throw new Error('Stopped: the checkout is at another commit.');
  const here = (f) => path.join(import.meta.dirname, f);
  const chat = spawnSync(process.execPath, [here('acp.mjs'), 'run', dsh, dir, run.patch, run.spec], {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 13 * 60000,
    maxBuffer: 1 << 26,
  });
  console.log(`run ${n} ${run.job} ${run.arm} ${(chat.stdout ?? '').trim()}`);
  console.log(
    execFileSync(process.execPath, [here('collect.mjs'), out, String(n), dir, ...sessions], {
      encoding: 'utf8',
    }).trim(),
  );
  if (chat.status !== 0) throw new Error('Stopped: the chat did not end as it should.');
  if (git('status', '--porcelain')) throw new Error('Stopped: the chat left its checkout not clean.');
}
