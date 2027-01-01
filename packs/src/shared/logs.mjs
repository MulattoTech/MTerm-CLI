// SPDX-License-Identifier: MIT
// Reads the logs of failed jobs and prints what failed. Shared by the test-logs and pr-review packs.
import { gh } from './pack.mjs';
import { analyse, condense, generic, importsUsed, PLACE } from './parse.mjs';

const GATE = /(gate did not succeed|did not all succeed|Require .* to have (passed|succeeded))/i;

/** Newer gh versions refuse to print a log that holds colour codes unless told to; older ones do not know the flag. */
async function jobLog(repo, id, timeoutMs) {
  const call = `repos/${repo}/actions/jobs/${id}/logs`;
  try {
    return await gh(['api', '--allow-escape-sequences', call], { timeoutMs });
  } catch (error) {
    if (!/unknown flag/.test(error.message)) throw error;
    return gh(['api', call], { timeoutMs });
  }
}

const nameOf = (title) =>
  title
    .replace(/ \(.*$/, '')
    .split('.')
    .at(-1);

/** A note that lines are missing makes the reader ask again, which costs far more than a few lines do. */
function shortened(lines, few, share) {
  const short = condense(lines);
  const all = lines.filter((l) => l.trim());
  const whole = all.join('\n').length;
  if (whole <= Math.min(share, few ? 4000 : 2500) && (few || short.hidden <= 12))
    return { lines: all, hidden: 0 };
  return short;
}

const size = (lines) => lines.reduce((n, l) => n + l.length + 1, 0);
/** What does not fit goes from the middle: the test stands first, and the error that ended it last. */
function fit({ lines, hidden }, share) {
  if (size(lines) <= share) return { lines, hidden };
  const end = [];
  let room = share - 24;
  for (let i = lines.length - 1; i >= 0 && size(end) + lines[i].length < room * 0.65; i--)
    end.unshift(lines[i]);
  const start = [];
  room -= size(end);
  for (const l of lines.slice(0, lines.length - end.length)) {
    if (size(start) + l.length >= room) break;
    start.push(l);
  }
  const left = lines.length - start.length - end.length;
  return { lines: [...start, `  [${left} lines]`, ...end], hidden: hidden + left };
}

/** Failures with the same error at the same place are one thing to fix, so only the first is shown. */
function grouped(failures) {
  const groups = new Map();
  for (const failure of failures) {
    const errors = failure.lines.filter((l) => /^E( |$)/.test(l));
    const place = failure.lines.findLast((l) => PLACE.test(l));
    const key = errors.length
      ? [...errors, place].join('\n').replace(/0x[0-9a-f]+/gi, '0x')
      : `only ${groups.size}`;
    const group = groups.get(key);
    if (group) group.same.push(failure);
    else groups.set(key, { failure, same: [] });
  }
  return [...groups.values()];
}

/** The test file as it was in that run. A help, not the answer: when it can't be read in time the answer goes without. */
async function sourceOf(repo, sha, file) {
  try {
    const call = `repos/${repo}/contents/${file}?ref=${sha}`;
    return await gh(['api', '-H', 'Accept: application/vnd.github.raw', call], { timeoutMs: 6000 });
  } catch {
    return '';
  }
}

export function render(budget, label, raw, { test, full }, floor = 0) {
  let shown = 0;
  for (const part of analyse(raw)) {
    if (part.kind === 'text') {
      const body = full ? { lines: part.lines.filter((l) => l.trim()), hidden: 0 } : generic(part.lines);
      budget.add(`${label}${part.step ? `\nstep: ${part.step}` : ''}`);
      for (const [i, l] of body.lines.entries())
        if (!budget.add(l)) {
          budget.note(`[${body.lines.length - i} more lines; raise max or use full=true]`);
          break;
        }
      shown++;
      continue;
    }
    const wanted = part.failures.filter((f) => !test || f.title.includes(test));
    budget.add(`${label}\n${part.summary || 'pytest'}`);
    const idOf = (title) => {
      const name = nameOf(title);
      return part.named.find((n) => n.id.endsWith(name));
    };
    // The inputs of a sub-test stand only in the title. Without them nobody can tell which case failed.
    const inputsOf = (failure, id) => {
      const inputs = id && / (\(.*\))$/.exec(failure.title)?.[1];
      return inputs ? ` ${inputs.slice(0, 300)}` : '';
    };
    const groups = full ? wanted.map((failure) => ({ failure, same: [] })) : grouped(wanted);
    // Share the room, so one huge failure cannot push the others out.
    let remaining = groups.length;
    for (const { failure, same } of groups) {
      const share = Math.max(700, Math.floor((budget.left - floor - 300) / remaining--));
      const id = idOf(failure.title);
      const head = `\nFAILED ${id ? id.id : failure.title}${inputsOf(failure, id)}`;
      if (!budget.add(head)) {
        budget.note(
          `[${remaining + 1} more failures: ${groups
            .slice(-remaining - 1)
            .flatMap((g) => [g.failure, ...g.same])
            .map((f) => f.title)
            .join('; ')
            .slice(0, 1200)}]`,
        );
        break;
      }
      const others = same.map((f) => `${nameOf(f.title)}${inputsOf(f, idOf(f.title))}`);
      const also = others.length
        ? `Same error at the same place in ${others.length} more: ${others.join('; ').slice(0, 900)}`
        : '';
      const room = share - head.length - also.length - 2;
      const body = full
        ? { lines: failure.lines, hidden: 0 }
        : fit(shortened(failure.lines, groups.length < 3, room), room);
      let printed = 0;
      for (const l of body.lines) {
        if (!budget.add(l)) break;
        printed++;
      }
      const left = body.lines.length - printed + body.hidden;
      if (left) budget.note(`[${left} lines left out; test="${nameOf(failure.title)}" full=true shows them]`);
      if (also) budget.note(also);
      shown++;
    }
    const covered = new Set(part.failures.map((f) => idOf(f.title)?.id));
    for (const n of part.named.filter((n) => !covered.has(n.id) && (!test || n.id.includes(test))))
      budget.add(`FAILED ${n.id} - ${n.reason.slice(0, 200)}`);
  }
  return shown;
}

/** The logs of these failed jobs, without the gate jobs that only repeat that another job failed. */
export async function failedLogs(repo, jobs, timeoutMs) {
  const logs = await Promise.all(
    jobs.map(async (job) => {
      try {
        return { job, raw: await jobLog(repo, job.id, timeoutMs) };
      } catch (error) {
        return { job, error: error.message };
      }
    }),
  );
  const gates = logs.filter(
    (l) => l.raw && GATE.test(l.raw) && analyse(l.raw).every((p) => p.kind === 'text'),
  );
  if (gates.length === logs.length) return { real: logs, gates: [] };
  return { real: logs.filter((l) => !gates.includes(l)), gates };
}
/** Which modules the first failing tests take their names from, read from the commit that the job tested. */
async function origins(repo, { job, raw }, sha) {
  const tests = [];
  for (const part of raw ? analyse(raw) : [])
    for (const f of part.failures ?? []) {
      const id = part.named.find((n) => n.id.endsWith(nameOf(f.title)))?.id;
      const file = id?.split('::')[0];
      if (file && /^[\w./-]+\.py$/.test(file) && !file.includes('..') && tests.length < 3)
        tests.push({ file, lines: f.lines });
    }
  const commit = job.head_sha ?? sha;
  if (!repo || !commit) return [];
  const sources = new Map();
  for (const { file } of tests) if (!sources.has(file)) sources.set(file, sourceOf(repo, commit, file));
  const found = await Promise.all(tests.map(async (t) => importsUsed(await sources.get(t.file), t.lines)));
  return [...new Set(found.flat())].slice(0, 12);
}

export async function renderLogs(budget, { real, gates }, options, { repo, sha } = {}) {
  const from = await Promise.all(real.map((log) => origins(repo, log, sha)));
  for (const [i, { job, raw, error }] of real.entries()) {
    const label = `JOB ${job.id}${job.name === 'job' ? '' : ` ${job.name}`}`;
    if (error) budget.add(`${label}\nlog unavailable: ${error}`);
    // Every job gets its part of the room, and what one leaves goes to the next.
    else render(budget, label, raw, options, budget.left * (1 - 1 / (real.length - i)));
    if (from[i].length) budget.add(`The test imports ${from[i].join('; ')}`.slice(0, 900));
  }
  if (gates.length) budget.note(`Also red because of the above: ${gates.map((g) => g.job.name).join(', ')}`);
}
