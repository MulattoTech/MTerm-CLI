// SPDX-License-Identifier: MIT
// Modified: 2027-01-01-code-github-codex-packs; the standing sentence for the code and GitHub tools.
// AI-Change: 2027-01-01-pack-router (Anthropic / Claude; self-reported); free rules that name the pack tool for a job.
// Plain rules, no model and no network. They only ever name a tool: nothing is hidden on their word.

// What a router host calls a pack tool, and the inputs it is mostly called with. Codex writes a tool's name with every dash
// turned into an underscore, so a name with dashes fails there when a job names it. These read the same in every agent app.
// The order is that of the host's first line, which may not have room for all: what costs a worker most comes first.
const SHORT: Record<string, { name: string; inputs?: string }> = {
  mterm_pack_code__read: { name: 'code_read', inputs: 'dir,want' },
  'mterm_pack_test-logs__failures': { name: 'ci_failures', inputs: 'repo,run' },
  'mterm_pack_pr-review__bundle': { name: 'pr_review', inputs: 'repo,pr' },
  mterm_pack_github__read: { name: 'github_read', inputs: 'repo,numbers' },
  mterm_pack_orca__help: { name: 'orca_help', inputs: 'q' },
};
const plain = (tool: string) =>
  SHORT[tool]?.name ?? tool.replace(/^mterm_pack_/, '').replace(/[^A-Za-z0-9]+/g, '_');
/** Short names by full name. Two tools that would share a short name both keep their full one. */
export function shortNames(tools: readonly string[]): Map<string, string> {
  const uses = new Map<string, number>([['mterm_find_tool', 1]]);
  for (const tool of tools) uses.set(plain(tool), (uses.get(plain(tool)) ?? 0) + 1);
  return new Map(tools.map((tool) => [tool, uses.get(plain(tool)) === 1 ? plain(tool) : tool]));
}

const LINE = 84;
/** The host's first line. Codex shows an agent the server's name and only 84 characters, so it holds the calls themselves. */
export function serverLine(tools: readonly string[]): string {
  const names = shortNames(tools);
  const order = Object.keys(SHORT);
  const rank = (tool: string) => (order.indexOf(tool) + 1 || order.length + 1) - 1;
  const ranked = [...tools].sort((a, b) => rank(a) - rank(b));
  const items = ranked.map((tool) => ({ name: names.get(tool)!, inputs: SHORT[tool]?.inputs }));
  const line = () =>
    `Before gh/git: ${items.map((i) => i.name + (i.inputs ? `({${i.inputs}})` : '')).join(', ')}.`;
  for (let i = items.length - 1; i > 0 && line().length > LINE; i--) items[i]!.inputs = undefined;
  while (items.length > 1 && line().length > LINE) items.pop();
  return line();
}

export type Pick = { pack: string; tool: string; args: Record<string, string> };
const FAIL = String.raw`(?:fail(?:s|ed|ing|ures?)?|red|broken|broke|flak\w+|timed out)`;
const words = (source: string) => new RegExp(source, 'i');
// A rule or a limit ("never push", "no browser") says what the job is not about.
const LIMIT = /\b(?:never|do not|don't|must not|not_run|without|unless|instead of)\b|^\W*no\b/i;
const PR = String.raw`(?:\bPRs?|\bpull requests?|\/pull\/)\s*#?\s*`;
const JOB_ID = /(?:\bjobs?\b|\/job\/)[\s#:]*(\d{10,13})\b/i;
const RUN_ID = /(?:\bruns?\b|\/runs\/)[\s#:]*(\d{9,13})\b/i;
const NAME = String.raw`([\w.-]+\/[\w-]+(?:\.[\w-]+)*)`;
const REPO = [
  words(String.raw`(?:github\.com\/|\brepo(?:sitory)?[\s:]+|-R )${NAME}`),
  words(String.raw`(?:${PR}\d+|\bruns?\s+\d+) (?:of|in|on|for) ${NAME}(?![\w/])`),
  words(String.raw`(?:^|[\s(])${NAME}(?:#\d| (?:PR|pull request)\b)`),
];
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
export function routeJob(text: string, packs: readonly string[], defaultRepo?: string): Pick[] {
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
  const repo = REPO.map((re) => re.exec(job)?.[1]).find(Boolean) ?? defaultRepo;
  if (repo) args.repo = repo;
  const pr = words(PR + String.raw`(\d{1,6})\b`).exec(all)?.[1];
  const picks: Pick[] = [];
  let length = 0;
  const opening = sentences.filter((s) => (length += s.length) - s.length <= 300);
  const review = REVIEW_FIRST.test(job) && any(REVIEW, opening) && !LOCAL.test(job);
  if (review && pr && packs.includes('pr-review'))
    picks.push({ pack: 'pr-review', tool: 'pr_review', args: { ...args, pr } });
  const reviewer = /\breview/i.test(all.slice(0, 200));
  if (packs.includes('test-logs') && !reviewer && any(LOGS) && FAILURE.test(all)) {
    const id = JOB_ID.exec(all)?.[1];
    const run = RUN_ID.exec(all)?.[1];
    const which: Record<string, string> = id ? { job: id } : run ? { run } : pr ? { pr } : {};
    picks.push({ pack: 'test-logs', tool: 'ci_failures', args: { ...args, ...which } });
  }
  return picks;
}

/** What routeLine knows beyond the job's own calls: which packs are installed, and the checkout and repository if known. */
export type Standing = { packs?: readonly string[]; dir?: string; repo?: string };

/**
 * The same sentence for every job, for the packs that read code and GitHub. Only listed, agents mostly ignored them;
 * this is the wording that the runs in docs/ORCA_TOOL_PACKS.md had.
 */
function standingLine({ packs = [], dir = 'ABS_CHECKOUT', repo = 'OWNER/NAME' }: Standing, server?: string) {
  const code = packs.includes('code');
  const github = packs.includes('github');
  if (!code && !github) return '';
  const checkout = JSON.stringify(dir.replaceAll('\\', '/'));
  const wants = ['some_function', 'Class.method', 'a/b.py:40-90', 'a/b.py', 'one_text|other_text'];
  const codeSays =
    'finds and reads code. Put every name, text and range you want to know next into one want list, and ask for nothing twice.';
  const githubSays =
    'gives state, checks, newest verdict and text of any pull requests and issues. It reads the newest comments and reviews for that, so there is no need to check it with gh.';
  const replaced = (codeTools: string) => [code && codeTools, github && 'gh'].filter(Boolean).join(' and ');
  const count = code && github ? 'Two' : 'One';
  const many = code && github;
  if (server !== undefined) {
    const call = (tool: string, inputs: string) =>
      `text((await tools.mcp__${server}__${tool}({${inputs}})).content[0].text)`;
    return [
      `${count} ${many ? 'calls replace' : 'call replaces'} most of ${replaced(github ? 'rg, Get-Content' : 'rg and Get-Content')} here. Use ${many ? 'them' : 'it'} in exec as ${many ? 'they stand' : 'it stands'}, no lookup needed:`,
      code && `${call('code_read', `dir:${checkout},want:${JSON.stringify(wants)}`)} ${codeSays}`,
      github && `${call('github_read', `repo:${JSON.stringify(repo)},numbers:[12,34]`)} ${githubSays}`,
    ]
      .filter(Boolean)
      .join('\n');
  }
  return [
    `${count} MCP ${many ? 'tools replace' : 'tool replaces'} most of ${replaced(github ? 'Grep, Read' : 'Grep and Read')} here:`,
    code && `code_read (dir ${checkout}, want [${wants.map((w) => `"${w}"`).join(', ')}]) ${codeSays}`,
    github && `github_read (repo ${JSON.stringify(repo)}, numbers [12, 34]) ${githubSays}`,
  ]
    .filter(Boolean)
    .join('\n');
}

/**
 * The instruction for the job's own text: the call for this job when one clearly fits, then the standing sentence.
 * Naming the tools there works in every agent app, whatever it shows of a tool list.
 * For Codex it holds the calls themselves: otherwise it spends a request on looking up the names and the inputs.
 */
export function routeLine(picks: readonly Pick[], codexServer?: string, standing: Standing = {}): string {
  const server = codexServer?.replace(/[^A-Za-z0-9_]/g, '_');
  const repo = standing.repo ?? picks.find((p) => p.args.repo)?.args.repo;
  return [jobLine(picks, server), standingLine({ ...standing, repo }, server)].filter(Boolean).join('\n');
}

function jobLine(picks: readonly Pick[], server?: string): string {
  if (!picks.length) return '';
  if (server !== undefined) {
    const calls = picks.map(({ tool, args }) => {
      const inputs = Object.entries(args).map(
        ([key, value]) => `${key}:${/^\d+$/.test(value) ? value : JSON.stringify(value)}`,
      );
      // An input to fill in stands bare, so a line that is run as it is stops at once and asks GitHub nothing.
      if (!args.repo) inputs.unshift('repo:OWNER_AND_NAME');
      return `text((await tools.mcp__${server}__${tool}({${inputs.join(',')}})).content[0].text)`;
    });
    return `Start with exec, no lookup needed, the name and inputs are complete: ${calls.join('; ')}`;
  }
  const named = picks.map(({ tool, args }) => {
    const inputs = Object.entries(args).map((a) => a.join('='));
    return tool + (inputs.length ? ` (${inputs.join(', ')})` : '');
  });
  return `Start with the MCP tool ${named.join(', then ')}.`;
}
