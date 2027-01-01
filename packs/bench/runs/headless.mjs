// SPDX-License-Identifier: MIT
// Runs prepared tasks one after another with DeepSeek Harness in its headless profile, without Orca, and collects each.
// The only change to the harness is its per-run --patch file. Each run starts a paid model.
// Usage: node packs/bench/runs/headless.mjs OUT_DIR CHECKOUT_DIR DSH_JS MAX_DOLLARS N [N ...]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';

const [, , out, checkout, dsh, cap, ...numbers] = process.argv;
const runs = JSON.parse(fs.readFileSync(path.join(out, 'runs.json'), 'utf8'));
const log = path.join(out, 'results.jsonl');
const rows = () =>
  fs.existsSync(log)
    ? fs
        .readFileSync(log, 'utf8')
        .trim()
        .split('\n')
        .filter(Boolean)
        .map((l) => JSON.parse(l))
    : [];
const git = (...args) => execFileSync('git', ['-C', checkout, ...args], { encoding: 'utf8' }).trim();
const minimum = Number(process.env.MIN_FREE_GB ?? 15);

for (const n of numbers.map(Number)) {
  const run = runs.find((r) => r.n === n);
  const spent = rows().reduce((sum, r) => sum + r.dollars, 0);
  if (!run || rows().some((r) => r.n === n))
    throw new Error(`Run ${n} does not exist or is already collected.`);
  if (spent >= Number(cap)) throw new Error(`Stopped: $${spent.toFixed(3)} spent, the cap is $${cap}.`);
  if (os.freemem() / 2 ** 30 < minimum) throw new Error(`Stopped: less than ${minimum} GB of memory free.`);
  if (git('status', '--porcelain')) throw new Error('Stopped: the checkout is not clean.');
  if (!git('rev-parse', 'HEAD').startsWith(run.checkout))
    throw new Error('Stopped: the checkout is at another commit.');
  const args = [
    dsh,
    'headless',
    '--patch',
    run.patch,
    '--permission-mode',
    'workspace-write',
    '--approval-policy',
    'never',
    '-',
  ];
  await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, {
      cwd: checkout,
      stdio: ['pipe', 'ignore', 'pipe'],
      windowsHide: true,
    });
    let errors = '';
    child.stderr.on('data', (d) => (errors = (errors + d).slice(-2000)));
    const timer = setTimeout(() => child.kill(), 15 * 60000);
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(`Run ${n} ended with ${code}: ${errors}`));
    });
    child.stdin.end(fs.readFileSync(run.spec, 'utf8'));
  });
  console.log(
    execFileSync(
      process.execPath,
      [path.join(import.meta.dirname, 'collect.mjs'), out, String(n), checkout],
      { encoding: 'utf8' },
    ).trim(),
  );
}
