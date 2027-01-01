// SPDX-License-Identifier: MIT
import { serve, Budget, PackError, ago } from './pack.mjs';
import { graphql, split, checks, verdict, verdictLine, pullLine } from './github.mjs';

const CONTEXTS = `statusCheckRollup{state contexts(first:100){totalCount nodes{__typename
 ... on CheckRun{name conclusion status databaseId} ... on StatusContext{context state}}}}`;
const PULL = `number title state isDraft mergeable mergeStateStatus reviewDecision headRefOid updatedAt
 autoMergeRequest{enabledAt} labels(first:10){nodes{name}}
 timelineItems(itemTypes:[REMOVED_FROM_MERGE_QUEUE_EVENT],last:1){nodes{... on RemovedFromMergeQueueEvent{createdAt reason}}}
 reviewThreads(first:50){totalCount nodes{isResolved}}
 commits(last:1){nodes{commit{${CONTEXTS}}}}
 comments(last:15){nodes{databaseId author{login} createdAt body}}
 reviews(last:10){nodes{databaseId author{login} submittedAt state body commit{oid}}}`;
const QUEUE = `mergeQueue{entries(first:30){totalCount nodes{position state enqueuedAt
 pullRequest{number title} headCommit{oid ${CONTEXTS}}}}}`;

function newestVerdict(p) {
  return [...p.comments.nodes, ...p.reviews.nodes]
    .map((c) => verdict(c, p.headRefOid))
    .filter(Boolean)
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))[0];
}

async function status(a) {
  const repo = split(a.repo);
  const budget = new Budget(a.max ?? 12000);
  const wanted = a.prs ?? [];
  // Aliases fetch every PR, the queue and main in one round trip.
  const pulls = wanted.length
    ? wanted.map((n) => `p${n}:pullRequest(number:${Number(n)}){${PULL}}`).join('\n')
    : `pullRequests(states:OPEN,first:${Math.min(a.limit ?? 30, 50)},orderBy:{field:UPDATED_AT,direction:DESC}){totalCount nodes{
       number title state isDraft mergeable mergeStateStatus reviewDecision headRefOid updatedAt autoMergeRequest{enabledAt}
       labels(first:10){nodes{name}} commits(last:1){nodes{commit{statusCheckRollup{state}}}}}}`;
  const data = await graphql(
    `query($owner:String!,$name:String!){repository(owner:$owner,name:$name){${QUEUE}
      defaultBranchRef{name target{... on Commit{oid committedDate statusCheckRollup{state}}}} ${pulls}}}`,
    repo,
  );
  const r = data.repository;
  if (!r) throw new PackError('Repository not found, or gh has no access to it.');
  const entries = r.mergeQueue?.entries.nodes ?? [];
  const queue = new Map(entries.map((e) => [e.pullRequest.number, e]));
  const main = r.defaultBranchRef;
  if (main)
    budget.add(
      `${main.name} ${main.target.oid.slice(0, 8)} ${ago(main.target.committedDate)} old, CI ${(main.target.statusCheckRollup?.state ?? 'none').toLowerCase()}; merge queue ${r.mergeQueue ? entries.length : 'not in use'}`,
    );
  if (wanted.length) {
    for (const n of wanted) {
      const p = r[`p${n}`];
      if (!p) {
        budget.add(`#${n} not found`);
        continue;
      }
      const lines = [pullLine(p, queue)];
      const e = queue.get(p.number);
      lines.push('  ' + checks(p.commits.nodes[0]?.commit));
      if (e) lines.push('  queue ' + checks(e.headCommit));
      const dropped = p.timelineItems.nodes[0];
      if (dropped && !e && p.state === 'OPEN')
        lines.push(
          `  left the merge queue ${ago(dropped.createdAt)} ago: ${dropped.reason ?? 'no reason given'}`,
        );
      const v = newestVerdict(p);
      lines.push(`  review: ${v ? verdictLine(v) : 'no verdict found'}`);
      const open = p.reviewThreads.nodes.filter((t) => !t.isResolved).length;
      if (open) lines.push(`  ${open} unresolved review thread(s)`);
      if (!budget.add(lines.join('\n'))) {
        budget.note(`[stopped before #${n}; ask for fewer PRs]`);
        break;
      }
    }
    return budget.toString();
  }
  for (const e of entries)
    budget.add(
      `queue #${e.position} ${e.state.toLowerCase()} ${ago(e.enqueuedAt)} PR #${e.pullRequest.number}; ${checks(e.headCommit)}`,
    );
  const list = r.pullRequests;
  for (const [i, p] of list.nodes.entries()) {
    const ci = (p.commits.nodes[0]?.commit.statusCheckRollup?.state ?? 'none').toLowerCase();
    if (!budget.add(`${pullLine(p, queue)} | CI ${ci} | ${ago(p.updatedAt)}`)) {
      budget.note(`[${list.nodes.length - i} more read but not shown]`);
      break;
    }
  }
  if (list.totalCount > list.nodes.length)
    budget.note(`[${list.totalCount - list.nodes.length} older open PRs; raise limit, or pass prs]`);
  return budget.toString();
}

await serve({ status });
