// SPDX-License-Identifier: MIT
// AI-Change: 2027-01-01-pack-router (Anthropic / Claude; self-reported); free rules that name the pack tool for a job.
// Plain rules, no model and no network. They only ever name a tool: nothing is hidden on their word.

/** What a pack is for, in the words of the host's one visible line. Codex shows an agent only about 84 characters. */
const USES: Record<string, string> = {
  'test-logs': 'failed CI or tests',
  'pr-review': 'PR reviews',
  orca: 'Orca commands',
  github: 'PR state',
  code: 'finding code',
};
export function serverLine(packs: readonly string[], more: boolean): string {
  const uses = packs.map((id) => USES[id] ?? id).join(', ');
  return `Use first for ${uses}${more ? '; finds any MTerm tool' : ''}.`;
}

export type Pick = { pack: string; tool: string; args: Record<string, string> };
const FAIL = String.raw`(?:fail(?:s|ed|ing|ures?)?|red|broken|broke|flak\w+|timed out)`;
const words = (source: string) => new RegExp(source, 'i');
// A rule or a limit ("never push", "no browser") says what the job is not about.
const LIMIT = /\b(?:never|do not|don't|must not|not_run|without|unless|instead of)\b|^\W*no\b/i;
const PR = String.raw`(?:\bPRs?|\bpull requests?|\/pull\/)\s*#?\s*`;
const JOB_ID = /(?:\bjobs?\b|\/job\/)[\s#:]*(\d{10,13})\b/i;
const RUN_ID = /(?:\bruns?\b|\/runs\/)[\s#:]*(\d{9,13})\b/i;
const FAILURE = words(String.raw`\b${FAIL}\b`);
const LOGS = [
  /--log\b|\b(?:run|job|ci|hosted|failed|failure) logs?\b/i,
  JOB_ID,
  words(String.raw`\b${FAIL}\b.*\b\d{11,12}\b|\b\d{11,12}\b.*\b${FAIL}\b`),
];
const REVIEW = [
  words(String.raw`\breview\w*\b.{0,120}${PR}\d`),
  words(String.raw`${PR}\d.{0,80}\b(?:review|verdict|no-go|findings?)\b`),
];
// A review job says so in its first words. A job that fixes, publishes or finishes a pull request only mentions one.
const REVIEW_FIRST =
  /^\W*(?:(?!(?:publish|resolve|finish|fix|repair|address|update|merge|continue)\b)[\w-]+[\s:,]+){0,8}?review/i;
// The pack reads what GitHub has. A candidate that only exists on this PC isn't there, and some jobs keep GitHub out.
const LOCAL = new RegExp(
  [
    String.raw`\b(?:unpublished|pre-publication|local(?:ly)?|private|projection)\b[^.\n]{0,40}\b(?:candidate|review|projection|PR|branch|head|check)\b`,
    String.raw`\b(?:PRs?|pull request)\s*#?\d+ local\b|\bno github (?:calls|access|reads?)\b|\bgit objects only\b|\blocal git\b`,
  ].join('|'),
  'i',
);

/** The pack tools that this job's text calls for, the surest first. Empty when unsure: then nothing is suggested. */
export function routeJob(text: string, packs: readonly string[]): Pick[] {
  // Orca's Lead may paste a rules file first, closed by a line such as "--- end worker-safety.txt ---".
  const job = (
    text
      .slice(0, 20000)
      .split(/^-+ end [^\n]*-+\s*$/im)
      .at(-1) ?? ''
  ).trim();
  const sentences = job.split(/(?<=[.;!?])\s+|\n+/).filter((s) => s.trim() && !LIMIT.test(s));
  const any = (tests: RegExp[], among = sentences) => among.some((s) => tests.some((re) => re.test(s)));
  const all = sentences.join('\n');
  const args: Record<string, string> = {};
  const repo = /(?:github\.com\/|\brepo(?:sitory)?[\s:]+|-R )([\w.-]+\/[\w-]+(?:\.[\w-]+)*)/i.exec(job)?.[1];
  if (repo) args.repo = repo;
  const pr = words(PR + String.raw`(\d{1,6})\b`).exec(all)?.[1];
  const picks: Pick[] = [];
  let length = 0;
  const opening = sentences.filter((s) => (length += s.length) - s.length <= 300);
  const review = REVIEW_FIRST.test(job) && any(REVIEW, opening) && !LOCAL.test(job);
  if (review && pr && packs.includes('pr-review'))
    picks.push({ pack: 'pr-review', tool: 'mterm_pack_pr-review__bundle', args: { ...args, pr } });
  const reviewer = /\breview/i.test(all.slice(0, 200));
  if (packs.includes('test-logs') && !reviewer && any(LOGS) && FAILURE.test(all)) {
    const id = JOB_ID.exec(all)?.[1];
    const run = RUN_ID.exec(all)?.[1];
    const which: Record<string, string> = id ? { job: id } : run ? { run } : pr ? { pr } : {};
    picks.push({ pack: 'test-logs', tool: 'mterm_pack_test-logs__failures', args: { ...args, ...which } });
  }
  return picks;
}

/** One line for the job's own text. Naming the tool there works in every agent app, whatever it shows of a tool list. */
export function routeLine(picks: readonly Pick[]): string {
  const named = picks.map(
    ({ tool, args }) =>
      tool +
      (Object.keys(args).length
        ? ` (${Object.entries(args)
            .map((a) => a.join('='))
            .join(', ')})`
        : ''),
  );
  return named.length ? `Start with the MCP tool ${named.join(', then ')}.` : '';
}
