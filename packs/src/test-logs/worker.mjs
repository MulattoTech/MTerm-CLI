// SPDX-License-Identifier: MIT
import fs from 'node:fs/promises';
import path from 'node:path';
import { serve, gh, api, repoName, Budget, PackError, ago } from './pack.mjs';
import { analyse, condense, generic } from './parse.mjs';

const GATE = /(gate did not succeed|did not all succeed|Require .* to have (passed|succeeded))/i;

/** Newer gh versions refuse to print a log that holds colour codes unless told to; older ones do not know the flag. */
async function jobLog(repo, id) {
  const call = `repos/${repo}/actions/jobs/${id}/logs`;
  try {
    return await gh(['api', '--allow-escape-sequences', call]);
  } catch (error) {
    if (!/unknown flag/.test(error.message)) throw error;
    return gh(['api', call]);
  }
}

async function jobsOfRun(repo, run) {
  const data = await api(`repos/${repo}/actions/runs/${run}/jobs?per_page=100&filter=latest`);
  return data.jobs.filter((j) => ['failure', 'timed_out'].includes(j.conclusion));
}

/** A PR can fail on its own head or later in the merge queue. The newest failing run of each is reported. */
async function jobsOfPull(repo, pr) {
  const [pull, queued] = await Promise.all([
    api(`repos/${repo}/pulls/${pr}`),
    api(`repos/${repo}/actions/runs?event=merge_group&per_page=100`),
  ]);
  const own = await api(`repos/${repo}/actions/runs?head_sha=${pull.head.sha}&per_page=100`);
  const latest = new Map();
  for (const r of own.workflow_runs) {
    const key = r.workflow_id;
    if (!latest.has(key) || r.run_number > latest.get(key).run_number) latest.set(key, r);
  }
  const queue = queued.workflow_runs.find((r) => r.head_branch?.includes(`/pr-${pr}-`));
  const notes = [];
  const runs = [...latest.values()].filter((r) => ['failure', 'timed_out'].includes(r.conclusion));
  const pending = [...latest.values()].filter((r) => r.status !== 'completed').length;
  if (pending) notes.push(`${pending} workflow(s) still running on head ${pull.head.sha.slice(0, 8)}.`);
  if (queue) {
    notes.push(
      `Latest merge-queue run ${queue.id}: ${queue.conclusion ?? queue.status}, ${ago(queue.created_at)} ago.`,
    );
    if (queue.conclusion === 'failure' && !runs.some((r) => r.id === queue.id)) runs.push(queue);
  }
  const jobs = (await Promise.all(runs.slice(0, 6).map((r) => jobsOfRun(repo, r.id)))).flat();
  return { jobs, notes };
}

function render(budget, label, raw, { test, full }) {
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
      const name = title
        .replace(/ \(.*$/, '')
        .split('.')
        .at(-1);
      return part.named.find((n) => n.id.endsWith(name));
    };
    // Share the room, so one huge failure cannot push the others out.
    let remaining = wanted.length;
    for (const failure of wanted) {
      const share = Math.max(700, Math.floor((budget.left - 300) / remaining--));
      const body = full ? { lines: failure.lines, hidden: 0 } : condense(failure.lines);
      const id = idOf(failure.title);
      const head = `\nFAILED ${id ? id.id : failure.title}`;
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
          `[${body.hidden + left} lines left out; test="${failure.title.split('.').at(-1).slice(0, 80)}" full=true shows them]`,
        );
      shown++;
    }
    const covered = new Set(part.failures.map((f) => idOf(f.title)?.id));
    for (const n of part.named.filter((n) => !covered.has(n.id) && (!test || n.id.includes(test))))
      budget.add(`FAILED ${n.id} - ${n.reason.slice(0, 200)}`);
  }
  return shown;
}

async function failures(a) {
  const budget = new Budget(a.max ?? 12000);
  if (a.path) {
    if (!path.isAbsolute(a.path)) throw new PackError('path must be absolute.');
    const stat = await fs.stat(a.path).catch(() => undefined);
    if (!stat?.isFile()) throw new PackError('No file at path.');
    if (stat.size > 64 << 20) throw new PackError('Log is larger than 64 MB.');
    render(budget, `LOG ${path.basename(a.path)}`, await fs.readFile(a.path, 'utf8'), a);
    return budget.toString();
  }
  const repo = repoName(a.repo);
  let jobs;
  let notes = [];
  if (a.job) jobs = [{ id: a.job, name: 'job' }];
  else if (a.run) jobs = await jobsOfRun(repo, a.run);
  else if (a.pr) ({ jobs, notes } = await jobsOfPull(repo, a.pr));
  else throw new PackError('Give one of pr, run, job or path.');
  for (const n of notes) budget.add(n);
  if (!jobs.length) return budget.toString() + '\nNo failed jobs.';
  const logs = await Promise.all(
    jobs.slice(0, 12).map(async (job) => {
      try {
        return { job, raw: await jobLog(repo, job.id) };
      } catch (error) {
        return { job, error: error.message };
      }
    }),
  );
  // A gate job only repeats that another job failed.
  const gates = logs.filter(
    (l) => l.raw && GATE.test(l.raw) && analyse(l.raw).every((p) => p.kind === 'text'),
  );
  const real = gates.length < logs.length ? logs.filter((l) => !gates.includes(l)) : logs;
  for (const { job, raw, error } of real) {
    const label = `JOB ${job.id}${job.name === 'job' ? '' : ` ${job.name}`}`;
    if (error) budget.add(`${label}\nlog unavailable: ${error}`);
    else render(budget, label, raw, a);
  }
  if (real !== logs && gates.length)
    budget.note(`Also red because of the above: ${gates.map((g) => g.job.name).join(', ')}`);
  if (jobs.length > 12) budget.note(`[${jobs.length - 12} more failed jobs not read]`);
  return budget.toString();
}

await serve({ failures });
