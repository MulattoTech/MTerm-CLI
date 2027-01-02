// SPDX-License-Identifier: MIT
// Compares the arms of the collected runs, job by job. Usage: node packs/bench/runs/summary.mjs OUT_DIR
import fs from 'node:fs';
import path from 'node:path';
const rows = fs
  .readFileSync(path.join(process.argv[2], 'results.jsonl'), 'utf8')
  .trim()
  .split('\n')
  .map((l) => JSON.parse(l));
const mean = (list, f) => list.reduce((n, r) => n + f(r), 0) / list.length;
for (const job of new Set(rows.map((r) => r.job))) {
  const base = rows.filter((r) => r.job === job && ['today', 'none'].includes(r.arm));
  for (const arm of ['today', 'listed', 'named', 'handed', 'none', 'routed']) {
    const set = rows.filter((r) => r.job === job && r.arm === arm);
    if (!set.length) continue;
    const packCalls = (r) =>
      Object.entries(r.tools).reduce((n, [name, count]) => n + (/mterm(_pack)?_/.test(name) ? count : 0), 0);
    const show = (name, f, digits = 0) => {
      const v = mean(set, f);
      const b = base.length ? mean(base, f) : 0;
      const change = !['today', 'none'].includes(arm) && b ? ` (${Math.round(100 * (v / b - 1))}%)` : '';
      return `${name} ${v.toFixed(digits)}${change} [${set.map((r) => f(r).toFixed(digits)).join(', ')}]`;
    };
    const line = [
      show('tokens', (r) => r.input + r.out),
      show('uncached', (r) => r.miss),
      show('requests', (r) => r.requests),
      show('seconds', (r) => r.seconds ?? 0),
      show('score', (r) => r.score.got),
      show('dollars', (r) => r.dollars, 4),
      `pack calls [${set.map(packCalls).join(', ')}]`,
    ].join(' | ');
    console.log(`${job} / ${arm}: ${line}`);
  }
}
