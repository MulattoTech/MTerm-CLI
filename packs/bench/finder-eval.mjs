// SPDX-License-Identifier: MIT
// Scores the finder on questions with known answers. No model, and no server is started.
// Usage: node packs/bench/finder-eval.mjs UPSTREAM_JSON DIST [--misses]   (needs npm run build:code; DIST from packs/build.mjs)
import fs from 'node:fs';
import path from 'node:path';
import { ToolFinder } from '../../dist/tool-finder.js';
import { shortNames } from '../../dist/pack-router.js';

const [upstreamFile, dist, flag] = process.argv.slice(2);
const upstream = JSON.parse(fs.readFileSync(upstreamFile, 'utf8'));
const registry = JSON.parse(fs.readFileSync(path.join(dist, 'registry.json'), 'utf8'));
const packs = registry.packs.flatMap(({ id, manifestPath }) =>
  JSON.parse(fs.readFileSync(manifestPath, 'utf8')).tools.map((t) => ({
    pack: id,
    shown: true,
    name: shortNames([`mterm_pack_${id}__${t.name}`])
      .values()
      .next().value,
    fullName: `mterm_pack_${id}__${t.name}`,
    description: t.description,
    inputSchema: t.inputSchema,
    run: () => {},
  })),
);
const finder = new ToolFinder(packs, upstream);
const sets = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'finder-questions.json'), 'utf8'));
const signal = new AbortController().signal;
for (const [name, questions] of Object.entries(sets)) {
  let first = 0;
  let listed = 0;
  let chars = 0;
  for (const [q, want] of questions) {
    const text = (await finder.handle({ q }, signal)).content[0].text;
    chars += text.length;
    const found = finder.search(q);
    const shell = finder.shell(q) ?? '';
    const top = want.includes(found[0]) || want.some((w) => shell.startsWith(w));
    const any = top || want.some((w) => found.includes(w));
    first += top;
    listed += any;
    if (flag === '--misses' && !top)
      console.log(
        any ? 'listed' : 'MISSED',
        JSON.stringify(q),
        'want',
        want.join('|'),
        'got',
        found.join(', '),
        shell,
      );
  }
  const n = questions.length;
  if (n)
    console.log(
      `${name}: ${n} questions, first ${first}, among those listed ${listed}, missed ${n - listed}, mean answer ${Math.round(chars / n)} characters`,
    );
}
