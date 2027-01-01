// SPDX-License-Identifier: MIT
// Hands over facts from the Orca corpus: one at a time when asked, or the few a job needs before it starts.
// Every answer names its source and the Orca version it was checked on. Nothing here talks to Orca or changes it.
import fs from 'node:fs/promises';
import { serve, Budget, PackError, cut } from './pack.mjs';
import { installedVersion, searchCorpus } from './corpus.mjs';
import { Weights, fit, passage, terms } from './match.mjs';

const LEAST = 0.7; // below this share of the question's weight a passage would be a guess
const SURE = 0.95; // share of the question that a single answer has to account for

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
  if (answered) return budget.toString();

  // A wrong command costs more than a second look, so one answer is given only when it stands out.
  const hits = [
    ...recipes.map((r) => {
      const title = weights.rate(query, `${r.title.replace(/^\w+: /, '')} ${r.for}`);
      return {
        recipe: true,
        cover: title.share,
        score: title.share + 0.1 * weights.rate(query, r.text).share,
        text: `${r.title}\n${r.text}\n  source: ${r.src}`,
      };
    }),
    ...cards.topics.map((t) => {
      const r = weights.rate(query, `${t.id} ${t.summary}`);
      return {
        cover: r.share,
        score: r.share,
        text: `Checked fact (${t.id}): ${t.summary}\n  source: ${t.refs.join(', ')}`,
      };
    }),
    ...commands.map((c) => ({ ...fit(weights, query, c), command: c })),
  ].sort((x, y) => y.score - x.score);
  // A job recipe holds the command and its rules, so it wins over the bare command it is about.
  const recipe = hits.find((h) => h.recipe && h.cover >= SURE && h.score >= hits[0].score - 0.2);
  const first = recipe ?? hits[0];
  const second = hits.find((h) => h !== first);
  // A second recipe, or a fitting command that the recipe does not use, means the question may be about something else.
  const rival =
    recipe &&
    hits.find((h) =>
      h.recipe
        ? h !== recipe && h.cover >= SURE
        : h.command && h.cover >= LEAST && !recipe.text.includes(`orca ${h.command.c} `),
    );
  const sure =
    query.length > 1 &&
    first.cover >= SURE &&
    (!first.command || first.spelled === 1) &&
    ((recipe && !rival) || first.score - second.score >= 0.1 || (query.length > 2 && first.score >= 1.3));
  const passages = guide
    .map((g) => ({ ...passage(g.x, query, weights, a.full ? 2500 : 900), title: g.t }))
    .filter((p) => p.share >= (a.full ? LEAST : 0.85))
    .sort((x, y) => y.share - x.share || x.text.length - y.text.length)
    .map((p) => `${p.text}\n  source: orchestration guide, "${p.title}"`);

  let corpusNote = '';
  if (!sure && index.corpus && (a.full || !passages.length)) {
    const found = await searchCorpus(index.corpus, query, weights, {
      limit: a.full ? 3 : 1,
      chars: a.full ? 2000 : 900,
      least: a.full ? LEAST : 0.85,
      code: a.full,
    });
    if (found.problem) corpusNote = ` (${found.problem})`;
    else {
      corpusNote = ` or the ${found.total} corpus sections`;
      // Captured help is what the command list below already comes from.
      for (const h of found.hits.filter((h) => h.kind !== 'cli'))
        passages.push(
          `${h.title}:\n${h.text}\n  source: ${h.source}${h.kind === 'web' ? ', may differ from the installed build' : ''}`,
        );
    }
  }
  if (sure) {
    if (first.command) addCommand(budget, first.command, 2, a.full, query, weights);
    else budget.add(first.text);
  }
  const near = hits.filter((h) => h !== (sure ? first : undefined) && h.cover >= 0.3 && h.score >= 0.45);
  if (!sure && !near.length && !passages.length)
    return `${version}\nNo good match for "${cut(a.q, 80)}" in the built-in facts${corpusNote}. Not guessing. Jobs I have: ${recipes.map((r) => r.id).join(', ')}. Or give a command, such as "orchestration worker-start".`;
  if (!sure) budget.add('No sure match. The closest, to check before use:');
  for (const text of passages.slice(0, a.full ? 3 : sure ? 0 : 1)) budget.add(text);
  const line = (h) => (h.command ? `orca ${h.command.c}: ${cut(h.command.s, 90)}` : h.text.split('\n')[0]);
  if (sure) {
    if (near.length) budget.add(`Not it? ${near.slice(0, 3).map(line).join(' | ')}`);
  } else
    for (const [i, h] of near.slice(0, 7).entries())
      // The likeliest ones come ready to use, which saves asking again.
      budget.add(
        i < 3 && h.command
          ? `${cut(h.command.u, 260)}\n  ${cut(h.command.s, 120)}`
          : i < 2
            ? h.text
            : line(h),
      );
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
