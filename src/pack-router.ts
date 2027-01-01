// SPDX-License-Identifier: MIT
// AI-Change: 2027-01-01-pack-router (Anthropic / Claude; self-reported); free rules that name the pack tool for a job.
/** What each known pack is for: the words for the host's one visible line, and the tool a job should start with. */
type Rule = { pack: string; tool: string; use: string; score: (job: Job) => number };
type Job = { sentences: string[]; pr?: string; run?: string; repo?: string };
export type Pick = { pack: string; tool: string; score: number; args: Record<string, string> };

const PR = /(?:\bPRs?|\bpull requests?|\/pull\/)\s*#?\s*(\d{1,6})\b/i;
const RUN = /(?:\bruns?\b|\/runs\/)[\s#:]*(\d{9,13})\b/i;
// A rule or a limit ("never push", "no browser") says what the job is not about.
const LIMIT = /\b(?:never|do not|don't|must not|not_run|without|unless|instead of)\b|^\W*no\b/i;
const most = (job: Job, tests: Array<[RegExp, number]>) =>
  Math.max(0, ...job.sentences.flatMap((s) => tests.map(([re, n]) => (re.test(s) ? n : 0))));

const RULES: Rule[] = [
  {
    pack: 'test-logs',
    tool: 'mterm_pack_test-logs__failures',
    use: 'failed CI or tests',
    score: (job) =>
      most(job, [
        [/--log\b|\b(?:run|job|ci|hosted|failed|failure) logs?\b/i, 0.9],
        [
          /\b(?:ci|hosted|checks?|workflow|merge[ -]queue|merge_group|run|job|shard)\b.{0,80}\b(?:fail(?:s|ed|ing|ures?)?|red|broken)\b/i,
          0.7,
        ],
        [
          /\b(?:fail(?:s|ed|ing|ures?)?|red|broken)\b.{0,60}\b(?:ci|hosted|checks?|workflow|merge[ -]queue|merge_group|run|job|shard)\b/i,
          0.7,
        ],
      ]),
  },
  {
    pack: 'pr-review',
    tool: 'mterm_pack_pr-review__bundle',
    use: 'PR reviews',
    score: (job) =>
      job.pr
        ? most(job, [
            [/\breview\w*\b.{0,120}(?:\bPRs?\b|\bpull request|\/pull\/)\s*#?\s*\d/i, 0.9],
            [/(?:\bPRs?\b|\bpull request|\/pull\/)\s*#?\s*\d.{0,80}\b(?:review|verdict|no-go|findings?)\b/i, 0.7],
          ])
        : 0,
  },
  {
    pack: 'orca',
    tool: 'mterm_pack_orca__help',
    use: 'Orca commands',
    score: (job) =>
      most(job, [
        [/\borca (?:orchestration|automations?|bot|worktree|terminal|cli)\b/i, 0.7],
        [/\b(?:start|launch|dispatch|steer)\b.{0,40}\bworkers?\b/i, 0.7],
      ]),
  },
];

function read(text: string): Job {
  const sentences = text
    .slice(0, 20000)
    .split(/(?<=[.;!?])\s+|\n+/)
    .filter((s) => s.trim() && !LIMIT.test(s));
  const all = sentences.join('\n');
  return {
    sentences,
    pr: PR.exec(all)?.[1],
    run: RUN.exec(all)?.[1],
    repo: /\b(?:github\.com\/|repo(?:sitory)?[\s:]+|-R )([\w.-]+\/[\w.-]+?)(?=[/\s,;)]|\.?$|\.\s)/im.exec(text)?.[1],
  };
}

/** The packs whose job this text describes, the surest first. Empty when none is likely: then nothing is suggested. */
export function routeJob(text: string, packs: readonly string[], sure = 0.7): Pick[] {
  const job = read(text);
  return RULES.filter((rule) => packs.includes(rule.pack))
    .map((rule) => {
      const args: Record<string, string> = {};
      if (rule.pack !== 'orca') {
        if (job.repo) args.repo = job.repo;
        if (rule.pack === 'test-logs' && job.run) args.run = job.run;
        else if (job.pr) args.pr = job.pr;
      }
      return { pack: rule.pack, tool: rule.tool, score: rule.score(job), args };
    })
    .filter((pick) => pick.score >= sure)
    .sort((a, b) => b.score - a.score);
}
