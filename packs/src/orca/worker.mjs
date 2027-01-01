// SPDX-License-Identifier: MIT
// Answers "how do I do X in Orca" from pinned local data. Nothing here talks to Orca or changes it.
import fs from 'node:fs/promises';
import { serve, Budget, PackError, cut } from './pack.mjs';

const here = (name) => new URL(name, import.meta.url);
const read = async (name) => JSON.parse(await fs.readFile(here(name), 'utf8'));
const STOP = new Set(
  'a an and are as at be by can do for from how i in is it my of on or orca orchestration that the this to use what when where which with you your command commands'.split(
    ' ',
  ),
);
const words = (s) =>
  s
    .toLowerCase()
    .replace(/^\s*orca(\.exe)?\s+/, '')
    .split(/[^a-z0-9-]+/)
    .filter((w) => w.length > 1 && !STOP.has(w));
const stem = (w) => w.replace(/(ing|ed|es|s)$/, '');

function score(query, strong, weak) {
  const a = new Set(
    words(strong)
      .flatMap((w) => [w, ...w.split('-')])
      .map(stem),
  );
  const b = new Set(words(weak).map(stem));
  let n = 0;
  for (const q of query) n += a.has(q) ? 3 : b.has(q) ? 1 : 0;
  return n;
}

async function help(a) {
  const index = await read('index.json');
  const budget = new Budget(a.max ?? (a.full ? 16000 : 3500));
  const asked = a.q.trim();
  const query = [...new Set(words(asked).map(stem))];
  const recipes = await read('recipes.json');
  const commands = (await Promise.all(index.commandFiles.map(read))).flat();

  const plain = asked
    .toLowerCase()
    .replace(/^orca(\.exe)?\s+/, '')
    .replace(/\s+--.*$/, '');
  const exact = commands.filter(
    (c) => c.c === plain || c.c === `orchestration ${plain}` || c.a?.includes(plain),
  );
  const shown = new Set();
  const command = (c, notes) => {
    if (shown.has(c.c)) return;
    shown.add(c.c);
    budget.add(`${c.u}\n  ${c.s}`);
    if (c.e?.length) budget.add(`  e.g. ${c.e[0]}`);
    let n = 0;
    for (const note of c.n ?? []) {
      if (n >= notes) break;
      if (!budget.add('- ' + (a.full ? note : cut(note, 260)))) break;
      n++;
    }
    const left = (c.n?.length ?? 0) - n;
    if (left) budget.note(`  [${left} more notes; q="${c.c}" full=true]`);
  };

  if (exact.length) {
    for (const c of exact) command(c, a.full ? 99 : 6);
    const children = commands.filter((c) => c.c.startsWith(plain + ' ')).map((c) => c.c);
    if (children.length) budget.add(`subcommands: ${cut(children.join(', '), 600)}`);
  } else {
    const group = commands.filter((c) => c.c.startsWith(plain + ' '));
    if (group.length && !plain.includes('?')) {
      for (const c of group) if (!budget.add(`orca ${c.c}: ${cut(c.s, 110)}`)) break;
    } else {
      const best = recipes
        .map((r) => [score(query, `${r.id} ${r.title}`, r.for) + score(query, r.for, '') / 2, r])
        .filter(([s]) => s >= 3)
        .sort((x, y) => y[0] - x[0]);
      for (const [s, r] of best.slice(0, 2))
        if (s >= best[0][0] * 0.75) budget.add(`${r.title}\n${r.text}\n`);
      const hits = commands
        .map((c) => [score(query, c.c, `${c.s} ${(c.n ?? []).join(' ')}`), c])
        .filter(([s]) => s >= 3)
        .sort((x, y) => y[0] - x[0] || x[1].c.length - y[1].c.length);
      // A recipe already names its commands; without one, show the closest few.
      if (!best.length) for (const [, c] of hits.slice(0, 3)) command(c, 2);
      else {
        const more = hits.filter(([s, c]) => s >= best[0][0] && !best[0][1].text.includes(c.c)).slice(0, 3);
        if (more.length) budget.add(`Related commands: ${more.map(([, c]) => c.c).join(', ')}`);
      }
      const sections = (await read('guide.json'))
        .map((s) => [score(query, s.t, s.x), s])
        .filter(([s]) => s >= (best.length ? 5 : 3))
        .sort((x, y) => y[0] - x[0]);
      if (!best.length || a.full)
        for (const [, s] of sections.slice(0, a.full ? 3 : 1))
          budget.add(`From the Orca guide, "${s.t}":\n${a.full ? s.x : cut(s.x, 1500)}`);
      else if (sections.length)
        budget.add(
          `Guide sections on this: ${sections
            .slice(0, 4)
            .map(([, s]) => s.t)
            .join('; ')} (full=true adds them)`,
        );
      if (!best.length && !hits.length && !sections.length) {
        budget.add(
          `Nothing on "${cut(asked, 80)}". Jobs I have: ${recipes.map((r) => r.id).join(', ')}. Or give a command, such as "orchestration worker-start".`,
        );
      }
    }
  }
  if (index.notesFile) await ownerNotes(budget, index.notesFile, query, a.full);
  budget.note(`(Orca ${index.orcaVersion}; if a flag is refused, orca <command> --help on this PC decides)`);
  return budget.toString();
}

/** Paragraphs from the owner's own field guide on this PC. The path is set when the pack is built, never by the agent. */
async function ownerNotes(budget, file, query, full) {
  const text = await fs.readFile(file, 'utf8').catch(() => '');
  const blocks = text
    .split(/\r?\n(?=\r?\n|- |& |#)/)
    .map((t) => t.trim())
    .filter((t) => t.length > 30 && !t.startsWith('#'));
  const best = blocks
    .map((t) => [score(query, t, ''), t])
    .filter(([s]) => s >= Math.max(6, query.length * 2))
    .sort((x, y) => y[0] - x[0] || x[1].length - y[1].length);
  for (const [, t] of best.slice(0, full ? 4 : 1)) budget.add(`Local note: ${cut(t, full ? 1500 : 500)}`);
}

await serve({
  help: (a) => {
    if (!a.q?.trim()) throw new PackError('q is empty.');
    return help(a);
  },
});
