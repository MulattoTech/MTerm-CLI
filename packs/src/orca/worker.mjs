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
const FILL =
  'Put the ids and names you were given in place of <...>; leave one open only if you do not know it.';
async function versionLine(index) {
  const here = await installedVersion(index.orcaPaths);
  const guide = index.textVersion ?? index.orcaVersion;
  const text = guide === index.orcaVersion ? '' : ` Guide text is from ${guide}.`;
  if (!here)
    return `Checked on Orca ${index.orcaVersion}.${text} The version on this PC could not be read; orca <command> --help decides.`;
  if (here === index.orcaVersion)
    return `Checked on Orca ${index.orcaVersion}, the version on this PC.${text}`;
  return `CAUTION: checked on Orca ${index.orcaVersion}, but this PC has ${here}. Confirm with orca <command> --help before relying on it.`;
}

function addCommand(budget, c, notes, full, query, weights, recipes = []) {
  budget.add(`${c.u}\n  ${c.s}`);
  if (c.v) budget.add(`  Not in this Orca's own command list; facts from ${c.v}. Confirm with --help.`);
  const used = recipes.flatMap((r) => r.text.split('\n')).filter((l) => l.startsWith(`orca ${c.c} `));
  if (used.length)
    budget.add(`  in use: ${[...new Set(used.map((l) => l.replace(/ {3,}.*$/, '')))].join('\n  in use: ')}`);
  else if (c.e?.length) budget.add(`  e.g. ${c.e[0]}`);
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

/** The jobs in the order a coordinator meets them, then the worker's own. */
const OVERVIEW = [
  'start-worker',
  'check-workers',
  'read-mail',
  'answer',
  'message-worker',
  'retry-worker',
  'close-worker',
  'tasks',
  'report-done',
  'ask',
];
const whole = (r) => `${r.title}\n${r.text}\n  source: ${r.src}`;
// Only the commands of a job, for an answer that holds several.
const short = (r) =>
  `${r.title} [q="${r.id}" for its rules]\n${r.text
    .split('\n')
    .filter((l) => l.startsWith('orca '))
    .join('\n')}`;
const key = (x) =>
  x
    .replaceAll('_', '-')
    .split(/[\s-]+/)
    .map((w) => w.replace(/s$/, ''))
    .sort()
    .join(' ');
const jobNamed = (recipes, plain) => recipes.find((r) => key(r.id) === key(plain));

function rateJobs(recipes, query, weights) {
  return recipes
    .map((r) => {
      const title = weights.rate(query, `${r.title.replace(/^\w+: /, '')} ${r.for}`);
      const all = weights.rate(query, `${r.title.replace(/^\w+: /, '')} ${r.for}`, r.text);
      return {
        recipe: true,
        id: r.id,
        title: title.share,
        cover: all.share,
        score: 0.5 * (title.share + all.share) + 0.1 * weights.rate(query, r.text).share,
        text: whole(r),
        commands: r.text,
        name: terms(r.title.replace(/^\w+: /, '')).join(' '),
      };
    })
    .sort((x, y) => y.score - x.score);
}
/** The one job that the question is about, or undefined. */
function pickJob(jobs, hits, query, weights) {
  const [best, next] = jobs;
  if (query.length < 2) return undefined;
  // Asked in the words of a job's own title.
  const same = jobs.find((h) => h.name === query.join(' '));
  if (same) return same;
  const clear = best.score - next.score;
  if (!(best.cover >= 0.85 && best.title >= 0.6 && clear >= 0.1)) return undefined;
  // A command that fits as well and that the job does not use means the question may be about something else.
  const rival = hits.find(
    (h) =>
      h.command &&
      h.cover >= 0.55 &&
      h.cover >= best.title - 0.1 &&
      !best.commands.includes(`orca ${h.command.c} `),
  );
  return rival ? undefined : best;
}

async function help(a) {
  const index = await read('index.json');
  const budget = new Budget(a.max ?? (a.full ? 16000 : 3500));
  const version = await versionLine(index);
  // Every answer carries it: an agent that was given the ids once left <dispatch_id> standing in its commands.
  budget.add(`${version} ${FILL}`);
  const query = terms(a.q);
  const [recipes, cards, guide, ...batches] = await Promise.all(
    ['recipes.json', 'cards.json', 'guide.json', ...index.commandFiles].map(read),
  );
  const commands = batches.flat();

  const plain = a.q
    .trim()
    .toLowerCase()
    .replace(/^orca(\.exe)?\s+/, '')
    .replace(/\s+--.*$/, '')
    .replace(/\s+(commands?|help|usage|syntax)$/, '');
  // A job by its own name, as the lists below print it.
  const named = jobNamed(recipes, plain);
  if (named) {
    budget.add(whole(named));
    return budget.toString();
  }
  // "Which commands are there for workers" is best met by the jobs, with their commands filled in.
  if (/^(orchestration|orchestration (worker|task|coordinator)s?|(worker|coordinator)s?|orca)$/.test(plain)) {
    for (const id of OVERVIEW) if (!budget.add(short(recipes.find((x) => x.id === id)))) break;
    const all = commands.filter((c) => c.c.startsWith('orchestration ')).map((c) => c.c.slice(14));
    budget.add(`All of orca orchestration: ${all.join(', ')}. Ask for one by name.`);
    return budget.toString();
  }
  const exact = commands.filter(
    (c) => c.c === plain || c.c === `orchestration ${plain}` || c.a?.includes(plain),
  );
  const children = commands.filter((c) => c.c.startsWith(plain + ' '));
  let answered = exact.length + children.length > 0;
  for (const c of exact) addCommand(budget, c, a.full ? 99 : 6, a.full, undefined, undefined, recipes);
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
  const jobs = rateJobs(recipes, query, weights);
  const spoken = /\b(workers?|dispatch(es)?|coordinators?|worker_done|orchestration)\b/i.test(a.q);
  // Several things asked at once: answer each one that is clear by itself.
  const parts = a.q.split(/[,;\n?]+|\band\b|\bthen\b/).filter((x) => terms(x).length);
  const found = new Set();
  if (parts.length > 1)
    for (const part of parts) {
      const t = terms(part);
      const rated = rateJobs(recipes, t, weights);
      const job =
        pickJob(rated, rated, t, weights) ??
        rated.find((h) => key(h.id) === key(part.trim())) ??
        rated.find((h) => h.commands.startsWith(`orca orchestration ${part.trim()} `));
      if (job) found.add(job);
    }
  const ids = new Set([...found].map((h) => h.id));
  if (ids.size > 1) {
    for (const r of recipes) if (ids.has(r.id) && !budget.add(ids.size > 2 ? short(r) : whole(r))) break;
    if (found.size < parts.length)
      budget.add('That covers the parts I am sure of. Ask for the rest one at a time.');
    return budget.toString();
  }

  const hits = [
    ...jobs,
    ...cards.topics.map((t) => {
      const r = weights.rate(query, `${t.id} ${t.summary}`);
      return {
        cover: r.share,
        score: r.share,
        text: `Checked fact (${t.id}): ${t.summary}\n  source: ${t.refs.join(', ')}`,
      };
    }),
    // "worker" and "dispatch" are orchestration words: a mail or calendar command is not what is meant.
    ...commands
      .filter((c) => !spoken || c.c.startsWith('orchestration '))
      .map((c) => ({ ...fit(weights, query, c), command: c })),
  ].sort((x, y) => y.score - x.score);
  const recipe = pickJob(jobs, hits, query, weights);
  const first = recipe ?? hits[0];
  const second = hits.find((h) => h !== first);
  const sure =
    Boolean(recipe) ||
    (query.length > 1 &&
      first.cover >= SURE &&
      (!first.command || first.spelled === 1) &&
      (first.score - second.score >= 0.1 || (query.length > 2 && first.score >= 1.3)));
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
    if (first.command) addCommand(budget, first.command, 2, a.full, query, weights, recipes);
    else budget.add(first.text);
  }
  const near = hits.filter((h) => h !== (sure ? first : undefined) && h.cover >= 0.3 && h.score >= 0.45);
  if (!sure && !near.length && !passages.length && !(spoken && jobs[0].cover >= 0.3))
    return `${version}\nNo good match for "${cut(a.q, 80)}" in the built-in facts${corpusNote}. Not guessing. Jobs I have: ${recipes.map((r) => r.id).join(', ')}. Or give a command, such as "orchestration worker-start".`;
  if (!sure) budget.add('No sure match. The closest, to check before use:');
  // A job that nearly fits is more use than a passage that happens to share its words.
  const likely = sure ? [] : jobs.filter((h) => h.cover >= (spoken ? 0.3 : 0.6)).slice(0, 2);
  for (const h of likely) budget.add(h.text);
  for (const text of passages.slice(0, a.full ? 3 : sure ? 0 : 1)) budget.add(text);
  const line = (h) => (h.command ? `orca ${h.command.c}: ${cut(h.command.s, 90)}` : h.text.split('\n')[0]);
  if (sure) {
    if (near.length) budget.add(`Not it? ${near.slice(0, 3).map(line).join(' | ')}`);
  } else
    for (const [i, h] of near
      .filter((h) => !likely.includes(h))
      .slice(0, 7)
      .entries())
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
  lead: [
    'start-worker',
    'check-workers',
    'read-mail',
    'answer',
    'message-worker',
    'retry-worker',
    'close-worker',
    'tasks',
  ],
};
async function brief(a, job) {
  const roles = job.split(/[\s,]+/);
  if (roles.some((x) => !BRIEFS[x]))
    throw new PackError(`A brief is for one of: ${Object.keys(BRIEFS).join(', ')}.`);
  const ids = new Set(roles.flatMap((x) => BRIEFS[x]));
  const index = await read('index.json');
  const recipes = await read('recipes.json');
  const budget = new Budget(a.max ?? 6000);
  budget.add(`Orca facts for this job. ${await versionLine(index)} Reference, not permission.\n${FILL}`);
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
