// SPDX-License-Identifier: MIT
// Reads the logs of failed jobs and prints what failed. Shared by the test-logs and pr-review packs.
import { gh } from './pack.mjs';
import { analyse, condense, generic, importsUsed } from './parse.mjs';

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
function shortened(lines, alone) {
  const short = condense(lines);
  if (short.hidden > 12 && !alone) return short;
  const all = lines.filter((l) => l.trim());
  return all.join('\n').length > (alone ? 4000 : 2500) ? short : { lines: all, hidden: 0 };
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

export function render(budget, label, raw, { test, full }) {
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
    // Share the room, so one huge failure cannot push the others out.
    let remaining = wanted.length;
    for (const failure of wanted) {
      const share = Math.max(700, Math.floor((budget.left - 300) / remaining--));
      const id = idOf(failure.title);
      // The inputs of a sub-test stand only in the title. Without them nobody can tell which case failed.
      const inputs = id && / (\(.*\))$/.exec(failure.title)?.[1];
      const head = `\nFAILED ${id ? id.id : failure.title}${inputs ? ` ${inputs.slice(0, 300)}` : ''}`;
      const body = full ? { lines: failure.lines, hidden: 0 } : shortened(failure.lines, wanted.length === 1);
      if (!budget.add(head)) {
        budget.note(
          `[${remaining + 1} more failures: ${wanted
            .slice(-remaining - 1)
            .map((f) => f.title)
            .join('; ')
            .slice(0, 1200)}]`,
        );
        break;
      }
      let used = head.length;
      let printed = 0;
      for (const l of body.lines) {
        if (used + l.length > share || !budget.add(l)) break;
        used += l.length + 1;
        printed++;
      }
      const left = body.lines.length - printed;
      if (left || body.hidden)
        budget.note(
          `[${body.hidden + left} lines left out; test="${nameOf(failure.title)}" full=true shows them]`,
        );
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
    else render(budget, label, raw, options);
    if (from[i].length) budget.add(`The test imports ${from[i].join('; ')}`.slice(0, 900));
  }
  if (gates.length) budget.note(`Also red because of the above: ${gates.map((g) => g.job.name).join(', ')}`);
}
