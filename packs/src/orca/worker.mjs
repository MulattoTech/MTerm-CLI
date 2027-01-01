// SPDX-License-Identifier: MIT
// Hands over facts from the Orca corpus: one at a time when asked, or the few a job needs before it starts.
// Every answer names its source and the Orca version it was checked on. Nothing here talks to Orca or changes it.
import fs from 'node:fs/promises';
import { serve, Budget, PackError, cut } from './pack.mjs';
import { installedVersion, searchCorpus } from './corpus.mjs';
import { Weights, named, passage, terms } from './match.mjs';

const LEAST = 0.7; // below this share of the question's weight an answer would be a guess

const read = async (name) => JSON.parse(await fs.readFile(new URL(name, import.meta.url), 'utf8'));
async function versionLine(index) {
  const installed = await installedVersion(index.orcaPaths);
  if (!installed)
    return `Checked on Orca ${index.orcaVersion}. The version on this PC could not be read; orca <command> --help decides.`;
  if (installed === index.orcaVersion) return `Checked on Orca ${index.orcaVersion}, the version on this PC.`;
  return `CAUTION: checked on Orca ${index.orcaVersion}, but this PC has ${installed}. Confirm with orca <command> --help before relying on it.`;
}

function addCommand(budget, c, notes, full, query, weights) {
  budget.add(`${c.u}\n  ${c.s}`);
  if (c.e?.length) budget.add(`  e.g. ${c.e[0]}`);
  let n = 0;
  // For a question, the notes that answer it come before the ones that merely stand first.
  const list = [...(c.n ?? [])];
  if (query && !full) {
    const score = new Map(list.map((x) => [x, weights.rate(query, x).points]));
    list.sort((x, y) => score.get(y) - score.get(x));
  }
  for (const note of list) {
    if (n >= notes || !budget.add('- ' + (full ? note : cut(note, 260)))) break;
    n++;
  }
  const left = (c.n?.length ?? 0) - n;
  if (left) budget.note(`  [${left} more notes; q="${c.c}" full=true]`);
  budget.add(`  source: orca ${c.c} --help`);
}

async function help(a) {
  const index = await read('index.json');
  const budget = new Budget(a.max ?? (a.full ? 16000 : 3500));
  const version = await versionLine(index);
  budget.add(version);
  const query = terms(a.q);
  const [recipes, cards, guide, ...batches] = await Promise.all(
    ['recipes.json', 'cards.json', 'guide.json', ...index.commandFiles].map(read),
  );
  const commands = batches.flat();

  const plain = a.q
    .trim()
    .toLowerCase()
    .replace(/^orca(\.exe)?\s+/, '')
    .replace(/\s+--.*$/, '');
  const exact = commands.filter(
    (c) => c.c === plain || c.c === `orchestration ${plain}` || c.a?.includes(plain),
  );
  const children = commands.filter((c) => c.c.startsWith(plain + ' '));
  let answered = exact.length + children.length > 0;
  for (const c of exact) addCommand(budget, c, a.full ? 99 : 6, a.full);
  if (exact.length && children.length)
    budget.add(`subcommands: ${cut(children.map((c) => c.c).join(', '), 600)}`);
  else for (const c of children) if (!budget.add(`orca ${c.c}: ${cut(c.s, 110)}`)) break;

  const weights = new Weights([
    ...recipes.map((r) => `${r.title} ${r.for} ${r.text}`),
    ...cards.topics.map((t) => `${t.id} ${t.summary}`),
    ...guide.map((g) => `${g.t} ${g.x}`),
    ...commands.map((c) => `${c.u} ${c.s} ${(c.n ?? []).join(' ')}`),
  ]);
  let top = 0;
  let near = [];
  const shownNames = new Set();
  if (!answered) {
    const from = (items, order, rate, show) => items.map((item) => ({ item, order, show, ...rate(item) }));
    const every = [
      ...from(
        recipes,
        0,
        (r) => weights.rate(query, `${r.id} ${r.title} ${r.for}`, r.text),
        (r) => `${r.title}\n${r.text}\n  source: ${r.src}`,
      ),
      ...from(
        cards.topics,
        1,
        (t) => weights.rate(query, t.id, t.summary),
        (t) => `Checked fact (${t.id}): ${t.summary}\n  source: ${t.refs.join(', ')}`,
      ),
      ...from(
        commands,
        2,
        (c) => {
          const r = weights.rate(query, `${c.c} ${c.s}`, `${c.u} ${(c.n ?? []).join(' ')}`);
          return { ...r, bonus: 0.25 * named(query, c.c) };
        },
        (c) => c,
      ),
      ...from(
        guide,
        3,
        (g) => {
          const p = passage(`${g.x}`, query, weights, a.full ? 2500 : 900);
          return { share: p.share, points: p.points * 0.6, text: p.text };
        },
        (g, r) => `${r.text}\n  source: orchestration guide, "${g.t}"`,
      ),
    ];
    // Recipes and checked facts are short and exact, so a guide passage must cover clearly more to come first.
    const rank = (r) => r.share + (r.bonus ?? 0) - 0.06 * r.order;
    const ranked = every
      .filter((r) => r.share >= LEAST && r.points >= 3)
      .sort((x, y) => rank(y) - rank(x) || y.points - x.points);
    top = ranked[0]?.share ?? 0;
    near = every
      .filter((r) => r.item.c && r.share >= 0.4)
      .sort((x, y) => rank(y) - rank(x))
      .slice(0, 5)
      .map((r) => r.item);
    const shown = new Set();
    for (const r of ranked) {
      // One answer, plus one of another kind when it covers the question just as well.
      if (shown.size >= (a.full ? 4 : 2) || r.share < top - 0.05 || (!a.full && shown.has(r.order))) continue;
      shown.add(a.full ? r : r.order);
      const out = r.show(r.item, r);
      if (r.item.c) shownNames.add(r.item.c);
      if (typeof out === 'string') budget.add(out);
      else addCommand(budget, out, 2, false, query, weights);
    }
    answered = shown.size > 0;
  }

  let corpusNote = '';
  if (!exact.length && !children.length && (top < 0.85 || a.full) && index.corpus) {
    const found = await searchCorpus(index.corpus, query, weights, {
      limit: a.full ? 3 : 1,
      chars: a.full ? 2000 : 900,
      least: a.full ? LEAST : Math.max(LEAST, Math.min(1, top + 0.1)),
      code: a.full,
    });
    if (found.problem) corpusNote = ` (${found.problem})`;
    else {
      corpusNote = ` or the ${found.total} corpus sections`;
      for (const h of found.hits) {
        const name = /\/([a-z_]+(?:__?[a-z_-]+)*)\.txt$/
          .exec(h.source.split(':')[0])?.[1]
          .replaceAll('__', ' ');
        const known = h.kind === 'cli' && commands.find((c) => c.c === name);
        answered = true;
        if (known) {
          if (shownNames.has(known.c)) continue;
          shownNames.add(known.c);
          addCommand(budget, known, a.full ? 99 : 3, a.full, query, weights);
          continue;
        }
        budget.add(
          `${h.title}:\n${h.text}\n  source: ${h.source}${h.kind === 'web' ? ', may differ from the installed build' : ''}`,
        );
      }
    }
  }
  // The words of a question can point at the wrong command, so name the runners-up.
  const others = near.filter((c) => !shownNames.has(c.c)).slice(0, 3);
  if (answered && others.length)
    budget.add(`Not it? ${others.map((c) => `orca ${c.c}: ${cut(c.s, 70)}`).join(' | ')}`);
  if (!answered)
    return `${version}\nNo good match for "${cut(a.q, 80)}" in the built-in facts${corpusNote}. Not guessing.${near.length ? ` Nearest commands, not an answer: ${near.map((c) => c.c).join(', ')}.` : ''} Jobs I have: ${recipes.map((r) => r.id).join(', ')}. Or give a command, such as "orchestration worker-start".`;
  return budget.toString();
}

/** What each kind of worker asks about in practice, so it does not have to ask. */
const BRIEFS = {
  build: ['report-done', 'ask', 'quoting'],
  review: ['report-done', 'ask', 'quoting'],
  'fix-ci': ['report-done', 'ask', 'quoting'],
  lead: ['start-worker', 'check-workers', 'message-worker', 'answer', 'retry-worker', 'close-worker'],
};
async function brief(a, job) {
  const ids = BRIEFS[job];
  if (!ids) throw new PackError(`A brief is for one of: ${Object.keys(BRIEFS).join(', ')}.`);
  const index = await read('index.json');
  const recipes = await read('recipes.json');
  const budget = new Budget(a.max ?? 6000);
  budget.add(`Orca facts for this job. ${await versionLine(index)} Reference, not permission.`);
  for (const id of ids) {
    const r = recipes.find((x) => x.id === id);
    if (!budget.add(`${r.title}\n${r.text}`)) budget.note(`[left out: ${r.title}]`);
  }
  return budget.toString();
}

await serve({
  help: (a) => {
    const role = /^\s*brief\b\s*(.*?)\s*$/i.exec(a.q)?.[1];
    if (role !== undefined) return brief(a, role.toLowerCase());
    if (!terms(a.q).length) throw new PackError('q needs at least one telling word.');
    return help(a);
  },
});
