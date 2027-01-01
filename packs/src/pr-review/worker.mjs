// SPDX-License-Identifier: MIT
import { serve, gh, Budget, PackError, cut, kb } from './pack.mjs';
import { graphql, split, checks, verdict, verdictLine, pullLine } from './github.mjs';
import { parseDiff, rank, testNames, sections } from './diff.mjs';

const CONTEXTS = `statusCheckRollup{state contexts(first:100){totalCount nodes{__typename
 ... on CheckRun{name conclusion status databaseId} ... on StatusContext{context state}}}}`;

async function load(a) {
  const { owner, name } = split(a.repo);
  const data = await graphql(
    `query($owner:String!,$name:String!,$pr:Int!){repository(owner:$owner,name:$name){pullRequest(number:$pr){
      number title state isDraft mergeable mergeStateStatus reviewDecision headRefOid headRefName baseRefName baseRefOid
      additions deletions changedFiles body autoMergeRequest{enabledAt} labels(first:10){nodes{name}}
      commits(last:1){totalCount nodes{commit{${CONTEXTS}}}}
      closingIssuesReferences(first:5){nodes{number title state body}}
      comments(last:40){totalCount nodes{databaseId author{login} createdAt body}}
      reviews(last:30){nodes{databaseId author{login} submittedAt state body commit{oid}}}
      reviewThreads(first:60){totalCount nodes{isResolved isOutdated path line comments(first:4){nodes{author{login} body}}}}
    }}}`,
    { owner, name, pr: a.pr },
  );
  const p = data.repository?.pullRequest;
  if (!p) throw new PackError(`PR #${a.pr} not found in ${a.repo}.`);
  return p;
}

/** "Refs #12" does not close an issue, so GitHub's own link list misses it. */
async function linked(a, p) {
  const known = p.closingIssuesReferences.nodes;
  if (known.length) return known;
  const numbers = [
    ...new Set(
      [
        ...`${p.title}\n${p.body}`.matchAll(
          /\b(?:refs?|closes?|fix(?:es)?|resolves?|part of|issue)\s+#(\d+)/gi,
        ),
      ].map((m) => Number(m[1])),
    ),
  ].slice(0, 2);
  if (!numbers.length) return [];
  const { owner, name } = split(a.repo);
  const fields = numbers.map(
    (n) => `i${n}:issueOrPullRequest(number:${n}){... on Issue{number title state body}}`,
  );
  const data = await graphql(
    `query($owner:String!,$name:String!){repository(owner:$owner,name:$name){${fields.join(' ')}}}`,
    { owner, name },
  );
  return Object.values(data.repository).filter((i) => i?.number);
}

const ISSUE = /accept|criteria|problem|scope|expected|reproduc|requirement|goal|steps/i;
const BODY =
  /what|why|change|summary|scope|approach|design|limit|risk|not[ _]run|remaining|gap|follow|breaking|migration/i;

function trimmed(budget, text, wanted, room) {
  const parts = sections(text);
  const skipped = [];
  let used = 0;
  for (const s of parts) {
    const useful = !s.title || wanted.test(s.title);
    if (!useful || used >= room) {
      if (s.text.trim()) skipped.push(`${s.title || 'rest'} (${kb(s.text.length)})`);
      continue;
    }
    const body = s.text
      .replace(/<!--[\s\S]*?-->/g, '')
      .replace(/\n{2,}/g, '\n')
      .trim();
    if (!body && !s.title) continue;
    const allowed = Math.max(200, room - used);
    budget.add((s.title ? `[${s.title}]\n` : '') + cut(body, allowed));
    if (body.length > allowed) skipped.push(`rest of ${s.title || 'intro'} (${kb(body.length - allowed)})`);
    used += Math.min(body.length, allowed);
  }
  if (skipped.length) budget.add(`[not shown: ${cut(skipped.join(', '), 500)}]`);
}

async function bundle(a) {
  const budget = new Budget(a.max ?? 24000);
  const diffText = gh(
    [
      'api',
      `repos/${split(a.repo).owner}/${split(a.repo).name}/pulls/${a.pr}`,
      '-H',
      'Accept: application/vnd.github.diff',
    ],
    { okCodes: [0] },
  ).catch((e) => e);
  if (a.files?.length) {
    const raw = await diffText;
    if (raw instanceof Error) throw raw;
    return onlyFiles(budget, parseDiff(raw), a.files, a.from ?? 0);
  }
  const p = await load(a);
  const [issues, raw] = await Promise.all([linked(a, p), diffText]);
  budget.add(pullLine(p));
  budget.add(
    `${p.headRefName} -> ${p.baseRefName} ${p.baseRefOid.slice(0, 8)}; ${p.changedFiles} files +${p.additions} -${p.deletions}; ${p.commits.totalCount} commits; head ${p.headRefOid}`,
  );
  budget.add(checks(p.commits.nodes[0]?.commit));

  const verdicts = [...p.comments.nodes, ...p.reviews.nodes]
    .map((c) => verdict(c, p.headRefOid))
    .filter(Boolean)
    .sort((x, y) => Date.parse(y.at) - Date.parse(x.at));
  budget.add(`\n## Earlier verdicts (${verdicts.length})`);
  for (const v of verdicts.slice(0, 6)) {
    budget.add(`${verdictLine(v)}, comment ${v.id}`);
    // A refusal carries the work still to do; an approval only matters for which commit it covers.
    if (!v.positive) budget.add(cut(v.body.replace(/\n{2,}/g, '\n'), 2500));
  }
  const other =
    p.comments.nodes.length -
    p.comments.nodes.filter((c) => verdicts.some((v) => v.id === c.databaseId)).length;
  if (other) budget.add(`[${other} other comment(s) not shown]`);
  const open = p.reviewThreads.nodes.filter((t) => !t.isResolved);
  if (open.length) {
    budget.add(`\n## Unresolved threads (${open.length})`);
    for (const t of open.slice(0, 15))
      budget.add(
        `${t.path}:${t.line ?? '?'}${t.isOutdated ? ' (outdated)' : ''}\n` +
          t.comments.nodes
            .map((c) => `  ${c.author?.login}: ${cut(c.body.replace(/\s+/g, ' '), 500)}`)
            .join('\n'),
      );
    if (open.length > 15) budget.note(`[${open.length - 15} more unresolved threads]`);
  }
  for (const i of issues) {
    budget.add(`\n## Issue #${i.number} ${i.state.toLowerCase()}: ${i.title}`);
    trimmed(budget, i.body ?? '', ISSUE, 2500);
  }
  budget.add('\n## PR description');
  trimmed(budget, p.body ?? '', BODY, 2500);
  if (raw instanceof Error) {
    budget.note(
      `\nDiff unavailable from GitHub: ${raw.message} Use git diff ${p.baseRefName}...${p.headRefOid.slice(0, 12)}.`,
    );
    return budget.toString();
  }
  showDiff(budget, parseDiff(raw));
  return budget.toString();
}

function showDiff(budget, files) {
  const order = rank(files);
  budget.add(`\n## Files`);
  for (const f of order) budget.add(`${f.path} +${f.added} -${f.removed}${f.note ? ` ${f.note}` : ''}`);
  budget.add(`\n## Diff`);
  const later = [];
  for (const f of order) {
    if (f.kind === 'source' && budget.left > 400) {
      if (budget.add(f.text)) continue;
      // Show as many whole hunks as fit and say where to go on.
      let shown = 0;
      budget.add(f.header);
      for (const h of f.hunks) {
        if (h.length > budget.left - 400) break;
        budget.add(h);
        shown++;
      }
      later.push(`${f.path} (${shown} of ${f.hunks.length} hunks shown)`);
      continue;
    }
    if (f.kind === 'test') {
      const names = testNames(f);
      later.push(`${f.path} ${names.length ? `adds: ${cut(names.join(', '), 400)}` : '(test)'}`);
    } else later.push(`${f.path} (${f.kind})`);
  }
  if (later.length) budget.note(`\n## NOT SHOWN, ask again with files=[...]\n${cut(later.join('\n'), 5000)}`);
}

function onlyFiles(budget, files, wanted, from) {
  for (const w of wanted) {
    const f = files.find((x) => x.path === w) ?? files.find((x) => x.path.endsWith(w));
    if (!f) {
      budget.note(`${w}: not in this PR`);
      continue;
    }
    budget.add(f.header);
    const lines = f.text.split('\n').slice(1);
    let i = from;
    while (i < lines.length && budget.add(lines[i])) i++;
    if (i < lines.length) {
      budget.note(`[${f.path}: ${lines.length - i} more diff lines; ask with files=["${f.path}"] from=${i}]`);
      const rest = wanted.slice(wanted.indexOf(w) + 1);
      if (rest.length) budget.note(`[not reached: ${rest.join(', ')}]`);
      break;
    }
  }
  return budget.toString();
}

await serve({ bundle });
