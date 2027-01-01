// SPDX-License-Identifier: MIT
// Scores the router's rules on past jobs. No model, prints totals only unless a pack is named.
// Usage: node packs/bench/route-eval.mjs JOBS_JSONL SPLIT_DATE [--all] [PACK miss|wrong]
// One job per line: {"app","start","cwd","need":{"test-logs":n,"pr-review":n,"orca":n},"job":"text"}, where need counts the
// commands in that chat that the pack replaces. Rules are tuned on jobs before SPLIT_DATE; --all adds the later ones.
import fs from 'node:fs';
import { routeJob } from '../../src/pack-router.ts';

const [file, split, ...rest] = process.argv.slice(2);
const all = rest.includes('--all');
const [show, what] = rest.filter((a) => a !== '--all');
const jobs = fs
  .readFileSync(file, 'utf8')
  .trim()
  .split('\n')
  .map((l) => JSON.parse(l));
const PACKS = ['test-logs', 'pr-review'];
const pct = (a, b) => (b ? Math.round((100 * a) / b) + '%' : 'none');
const sets = [['before ' + split, jobs.filter((s) => s.start < split)]];
if (all) sets.push(['from ' + split, jobs.filter((s) => s.start >= split)]);
for (const [name, x] of sets) {
  console.log(`\n${name}: ${x.length} jobs`);
  const named = x.map((s) => new Set(routeJob(s.job, PACKS).map((r) => r.pack)));
  for (const pack of PACKS) {
    const needed = x.filter((s) => s.need[pack]).length;
    const said = named.filter((n) => n.has(pack)).length;
    const both = x.filter((s, i) => s.need[pack] && named[i].has(pack)).length;
    console.log(
      `${pack.padEnd(10)} needed ${needed} (${pct(needed, x.length)}), named ${said}, found ${pct(both, needed)}, right when named ${pct(both, said)}`,
    );
    if (show !== pack || x !== sets[0][1]) continue;
    const picked = x.filter((s, i) =>
      what === 'miss' ? s.need[pack] && !named[i].has(pack) : !s.need[pack] && named[i].has(pack),
    );
    const step = Math.ceil(picked.length / 14);
    for (const s of picked.filter((_, i) => i % step === 0))
      console.log('  #', s.cwd, JSON.stringify(s.need), s.job.slice(0, 420).replace(/\s+/g, ' '));
  }
  console.log(`no pack named: ${named.filter((n) => !n.size).length}`);
}
