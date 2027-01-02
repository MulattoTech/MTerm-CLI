// SPDX-License-Identifier: MIT
// Upper-bound projection from past sessions: if each category shrank by the measured share, how much input would be saved?
// Usage: node packs/bench/project.mjs MINED_JSONL  (lines from mine-sessions.mjs)
import fs from 'node:fs';
const rows = fs
  .readFileSync(process.argv[2], 'utf8')
  .trim()
  .split(/\r?\n/)
  .map((l) => JSON.parse(l));
// Measured against careful commands (packs/bench/compare.mjs); search and file reads only where a symbol or outline fits.
const CUT = JSON.parse(
  process.argv[3] ??
    '{"gh run log":0.9,"gh pr view/comments":0.8,"gh checks/queue/run list":0.6,"gh pr diff":0.15,"gh issue":0.6,"orca help/skill":0.85,"git grep/rg/Select-String":0.35,"file read":0.15,"git diff/show":0.05}',
);
for (const who of ['worker', 'lead']) {
  const g = { sessions: 0, turns: 0, input: 0, cached: 0, output: 0 };
  const cat = {};
  for (const r of rows) {
    for (const k in g) g[k] += r.group?.[who]?.[k] ?? 0;
    for (const [k, v] of Object.entries(r.split[who])) {
      const c = (cat[k] ??= [0, 0, 0]);
      v.forEach((x, i) => (c[i] += x));
    }
  }
  const T = (chars) => chars / 3.6; // characters per token seen in the stored outputs
  const fresh = g.input - g.cached;
  let first = 0;
  let carried = 0;
  for (const [k, share] of Object.entries(CUT)) {
    first += T(cat[k]?.[1] ?? 0) * share;
    carried += T(cat[k]?.[2] ?? 0) * share;
  }
  const all = Object.values(cat).reduce((a, v) => [a[0] + v[0], a[1] + v[1], a[2] + v[2]], [0, 0, 0]);
  const sizes = rows.flatMap((r) => r.sizes ?? []).filter(([t]) => t > 150 === (who === 'lead'));
  const median = (i) => sizes.map((x) => x[i]).sort((a, b) => a - b)[sizes.length >> 1];
  console.log(
    JSON.stringify({
      who,
      medianTurns: median(0),
      medianContextPerTurn: median(1),
      ...g,
      turnsPerSession: Math.round(g.turns / g.sessions),
      contextPerTurn: Math.round(g.input / g.turns),
      toolCallsPerSession: Math.round(all[0] / g.sessions),
      toolOutputShareOfFreshInput: +(T(all[1]) / fresh).toFixed(3),
      savedFreshInput: +(first / fresh).toFixed(3),
      savedAllInput: who === 'lead' ? 'not computed: long sessions compact' : +(carried / g.input).toFixed(3),
      // Cached input is billed at about a tenth; output at about eight times input.
      savedWeighted:
        who === 'lead'
          ? 'not computed'
          : +((first + (carried - first) * 0.1) / (fresh + g.cached * 0.1 + g.output * 8)).toFixed(3),
    }),
  );
}
