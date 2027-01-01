// SPDX-License-Identifier: MIT
// Output-size comparison on live data. No model is called. For every case it runs what a careful agent types today and
// the pack tool, and stores both outputs so a real tokenizer can count them (count-tokens.py).
// Usage: node packs/bench/compare.mjs DIST OUT_DIR CHECKOUT [group]
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { direct } from './direct.mjs';

const [, , dist, out, checkout, only] = process.argv;
const R = 'M-TechLabs/MJobs';
const CAP = 40000; // Codex cuts one command's output at about this size
fs.mkdirSync(out, { recursive: true });
const sh = (file, args, cwd) =>
  new Promise((resolve) => {
    execFile(file, args, { cwd, maxBuffer: 1 << 28, windowsHide: true }, (e, stdout, stderr) =>
      resolve(stdout || stderr || String(e ?? '')),
    );
  });
const gh = (...args) => sh('gh', args);
const git = (...args) => sh('git', ['-C', checkout, ...args]);
const cap = (s) => (s.length > CAP ? s.slice(0, CAP / 2) + '\n…truncated…\n' + s.slice(-CAP / 2) : s);
/** Same idea as rg -n -C context. */
const around = (text, re, context) => {
  const lines = text.split('\n');
  const keep = new Set();
  lines.forEach((l, i) => {
    if (re.test(l))
      for (let j = Math.max(0, i - context); j <= Math.min(lines.length - 1, i + context); j++) keep.add(j);
  });
  return [...keep]
    .sort((a, b) => a - b)
    .map((i) => `${i + 1}:${lines[i]}`)
    .join('\n');
};
const lines = async (file, a, b) =>
  fs
    .readFileSync(path.join(checkout, file), 'utf8')
    .split('\n')
    .slice(a - 1, b)
    .join('\n');
const grep = (...args) => git('grep', '-n', '-I', ...args);

const cases = [];
const add = (group, name, today, pack, needs = []) => cases.push({ group, name, today, pack, needs });

// --- failing CI ------------------------------------------------------------------------------------------------------
const FAIL = /FAILED |ERROR |AssertionError|short test summary|FAILURES|##\[error\]/;
for (const [run, why, ...needs] of [
  [
    53055847481,
    'integration shard, 1 failure',
    'test_structured_html_fallback_is_blocked_after_gone_feed',
    'Items in the second set but not the first',
    '_297.py:199',
  ],
  [53055844002, 'integration shard, 1 failure'],
  [53055375120, 'integration shard, 1 failure'],
  [53048604087, 'integration shard, 1 failure'],
  [53047569971, 'unit, 1 failure on main', 'OMITTED_TIMEOUT', 'test_browser_debug_capture.py:603'],
  [52584167613, 'unit, 1 failure', 'self.assertTrue(stream.closed)', 'test_source_http_client.py:226'],
  [52530101973, 'unit, 2 failures'],
  [52557975470, 'browser, 4 failed jobs'],
  [51162317825, 'node --test, 2 failures'],
  [50697102511, 'policy script, 2 errors', 'public CI must not use a personal runner'],
  [50672647724, 'apt mirror outage', '403  Forbidden'],
])
  add(
    'test-logs',
    `run ${run}: ${why}`,
    {
      careful: async () => [
        await gh(
          'run',
          'view',
          String(run),
          '-R',
          R,
          '--json',
          'headSha,event,status,conclusion,jobs',
          '--jq',
          '.headSha, (.jobs[]|select(.conclusion=="failure")|{name,databaseId})',
        ),
        around(await gh('run', 'view', String(run), '-R', R, '--log-failed'), FAIL, 5),
      ],
      plain: async () => [await gh('run', 'view', String(run), '-R', R, '--log-failed')],
    },
    [['test-logs', 'failures', { repo: R, run }]],
    needs,
  );

// --- PR and queue state ----------------------------------------------------------------------------------------------
const STATE =
  'number,title,state,isDraft,headRefOid,mergeable,mergeStateStatus,reviewDecision,labels,autoMergeRequest';
const state = async (n) => [
  await gh('pr', 'view', String(n), '-R', R, '--json', STATE),
  await gh('pr', 'checks', String(n), '-R', R),
  await gh(
    'pr',
    'view',
    String(n),
    '-R',
    R,
    '--json',
    'comments',
    '--jq',
    '.comments[-2:][]|{author:.author.login,createdAt,body}',
  ),
];
const lean = async (n) => [
  await gh(
    'pr',
    'view',
    String(n),
    '-R',
    R,
    '--json',
    STATE + ',comments',
    '--jq',
    '{number,title,state,isDraft,headRefOid,mergeable,mergeStateStatus,reviewDecision,labels:[.labels[].name],verdict:(.comments[-1]|{createdAt,body:(.body//""|.[0:300])})}',
  ),
  await gh(
    'pr',
    'checks',
    String(n),
    '-R',
    R,
    '--json',
    'name,state,link',
    '--jq',
    '.[]|select(.state!="SUCCESS" and .state!="SKIPPED")',
  ),
];
for (const n of [2377, 2375, 2401])
  add('github', `state of PR ${n}`, { careful: () => state(n), lean: () => lean(n) }, [
    ['github', 'status', { repo: R, prs: [n] }],
  ]);
add(
  'github',
  'state of 5 PRs',
  {
    careful: async () => (await Promise.all([2377, 2375, 2401, 2379, 2383].map(state))).flat(),
    lean: async () => (await Promise.all([2377, 2375, 2401, 2379, 2383].map(lean))).flat(),
  },
  [['github', 'status', { repo: R, prs: [2377, 2375, 2401, 2379, 2383] }]],
);
add(
  'github',
  'open PRs and merge queue',
  {
    careful: async () => [
      await gh(
        'pr',
        'list',
        '-R',
        R,
        '--state',
        'open',
        '--limit',
        '30',
        '--json',
        'number,title,isDraft,headRefOid,mergeStateStatus,labels,updatedAt',
      ),
      await gh(
        'run',
        'list',
        '-R',
        R,
        '--event',
        'merge_group',
        '--limit',
        '15',
        '--json',
        'databaseId,headBranch,status,conclusion,createdAt,name',
      ),
    ],
    lean: async () => [
      await gh(
        'pr',
        'list',
        '-R',
        R,
        '--state',
        'open',
        '--limit',
        '30',
        '--json',
        'number,title,isDraft,headRefOid,mergeStateStatus,labels,updatedAt',
        '--jq',
        '.[]|[.number,.isDraft,.mergeStateStatus,.headRefOid[0:8],.title]|@tsv',
      ),
      await gh(
        'run',
        'list',
        '-R',
        R,
        '--event',
        'merge_group',
        '--limit',
        '15',
        '--json',
        'headBranch,status,conclusion',
        '--jq',
        '.[]|[.headBranch,.status,.conclusion]|@tsv',
      ),
    ],
  },
  [['github', 'status', { repo: R }]],
);
add(
  'github',
  'only the head commit of one PR (pack should lose)',
  {
    careful: async () => [
      await gh('pr', 'view', '2377', '-R', R, '--json', 'headRefOid,state', '--jq', '.headRefOid,.state'),
    ],
  },
  [['github', 'status', { repo: R, prs: [2377] }]],
);

// --- review ----------------------------------------------------------------------------------------------------------
for (const [n, issue] of [
  [2407, 297],
  [2403, 232],
  [2401, 173],
  [2386, 462],
  [2377, 1],
  [2384, 460],
  [2375, 299],
  [2379, 108],
]) {
  const context = async () => [
    await gh(
      'pr',
      'view',
      String(n),
      '-R',
      R,
      '--json',
      'number,title,body,state,isDraft,headRefName,headRefOid,baseRefName,baseRefOid,labels,mergeable,mergeStateStatus,reviewDecision,comments,reviews,files',
      '--jq',
      'del(.comments[].id,.comments[].authorAssociation,.comments[].includesCreatedEdit,.comments[].isMinimized,.comments[].minimizedReason,.comments[].reactionGroups,.comments[].viewerDidAuthor)',
    ),
    await gh('pr', 'checks', String(n), '-R', R),
    await gh('issue', 'view', String(issue), '-R', R, '--json', 'number,title,state,body'),
  ];
  const diff = () => gh('pr', 'diff', String(n), '-R', R);
  add('pr-review', `PR ${n}, everything before the diff`, { careful: context }, [
    ['pr-review', 'bundle', { repo: R, pr: n }, (t) => t.split('\n## Diff')[0]],
  ]);
  add(
    'pr-review',
    `PR ${n}, context and every changed line`,
    { careful: async () => [...(await context()), { uncapped: await diff() }] },
    'FULL:' + n,
  );
}

// --- code ------------------------------------------------------------------------------------------------------------
const CODE = ['*.py', '*.ts', '*.tsx'];
const sym = (name, file, a, b, packArgs = {}) =>
  add(
    'code',
    `symbol ${name}`,
    { careful: async () => [await grep('-w', name, '--', ...CODE), await lines(file, a, b)] },
    [['code', 'symbol', { dir: checkout, name, ...packArgs }]],
  );
const SYMBOLS = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'symbols.json'), 'utf8'));
for (const s of SYMBOLS) sym(s.name, s.file, s.from, s.to, { lines: s.to - s.from + 1 });
for (const file of [
  'services/matching/engine.py',
  'apps/web/src/jobs-filters.tsx',
  'services/documents/ats_compatibility_registry.py',
  'workers/tasks.py',
])
  add(
    'code',
    `outline ${file}`,
    {
      careful: async () => [
        await grep(
          '-E',
          '^\\s*(async )?(def|class) |^(export )?(default )?(async )?(function|const|class|interface|type) ',
          '--',
          file,
        ),
      ],
      plain: async () => [await lines(file, 1, 600)],
    },
    [['code', 'outline', { dir: checkout, path: file }]],
  );
for (const q of ['CI / required', 'merge_group', 'FILESYSTEM_TIMEOUT_SECONDS', 'SOURCE_TIME_LIMIT'])
  add('code', `search ${q}`, { careful: async () => [await grep('-F', q)] }, [
    ['code', 'search', { dir: checkout, query: q }],
  ]);
add(
  'code',
  'search with two hits (pack should not win)',
  { careful: async () => [await grep('-F', 'TRUSTED_PROVIDER_APPLICABILITY_MISMATCH', '--', 'services')] },
  [['code', 'search', { dir: checkout, query: 'TRUSTED_PROVIDER_APPLICABILITY_MISMATCH', path: 'services' }]],
);
for (const [file, mod] of [
  ['services/documents/ats_resume_compatibility.py', 'ats_resume_compatibility'],
  ['services/discovery/sources/structured_text.py', 'structured_text'],
  ['packages/persistence/store.py', 'persistence.store'],
])
  add(
    'code',
    `impact ${file}`,
    { careful: async () => [await grep('-E', `(from|import) .*${mod}`, '--', ...CODE)] },
    [['code', 'impact', { dir: checkout, files: [file] }]],
  );

async function fullReview(pr) {
  const first = await direct(dist, 'pr-review', 'bundle', { repo: R, pr, max: 40000 });
  const all = [first];
  // Ask for everything the first page left out, until each source and test line has been shown.
  for (let guard = 0; guard < 12; guard++) {
    const last = all.at(-1).text;
    const more = /\[(.+): \d+ more diff lines; ask with files=\["(.+?)"\] from=(\d+)\]/.exec(last);
    const rest = /\[not reached: (.+)\]/.exec(last)?.[1].split(', ') ?? [];
    let files;
    let from;
    if (more) {
      files = [more[2]];
      from = Number(more[3]);
      pending.unshift(...rest.filter((f) => !pending.includes(f)));
    } else if (guard === 0) {
      pending = (first.text.split('\n## NOT SHOWN, ask again with files=[...]\n')[1] ?? '')
        .split('\n')
        .filter(Boolean)
        .map((l) => l.split(' ')[0]);
      files = pending.splice(0, 20);
    } else files = pending.splice(0, 20);
    if (!files?.length) break;
    all.push(
      await direct(dist, 'pr-review', 'bundle', {
        repo: R,
        pr,
        files,
        ...(from !== undefined && { from }),
        max: 40000,
      }),
    );
  }
  return all;
}
let pending = [];

const index = [];
const wanted = cases.filter((c) => !only || c.group === only);
const write = (name, text) => {
  fs.writeFileSync(path.join(out, name), text);
  return name;
};
for (const [i, c] of wanted.entries()) {
  const row = { group: c.group, name: c.name, needs: c.needs, today: {} };
  const id = `${c.group}-${String(i).padStart(2, '0')}`;
  for (const [style, f] of Object.entries(c.today)) {
    const t = performance.now();
    const parts = await f();
    const text = parts.map((p) => (typeof p === 'string' ? cap(p) : p.uncapped)).join('\n');
    row.today[style] = {
      calls: parts.length,
      ms: Math.round(performance.now() - t),
      chars: text.length,
      file: write(`${id}.${style}.txt`, text),
      has: c.needs.map((n) => text.includes(n)),
    };
  }
  const t = performance.now();
  const results =
    typeof c.pack === 'string'
      ? await fullReview(Number(c.pack.slice(5)))
      : await Promise.all(
          c.pack.map(async ([p, tool, args, pick]) => {
            const r = await direct(dist, p, tool, args);
            return pick ? { ...r, text: pick(r.text) } : r;
          }),
        );
  const text = results.map((r) => r.text).join('\n');
  row.pack = {
    calls: results.length,
    ms: Math.round(performance.now() - t),
    chars: text.length,
    file: write(`${id}.pack.txt`, text),
    wire: write(`${id}.pack.json`, results.map((r) => JSON.stringify({ text: [r.text] })).join('\n')),
    has: c.needs.map((n) => text.includes(n)),
  };
  index.push(row);
  console.log(
    `${c.group} | ${c.name} | ${Object.entries(row.today)
      .map(([s, r]) => `${s} ${r.calls}x ${r.chars} ${r.ms}ms${r.has.includes(false) ? ' MISSING' : ''}`)
      .join(
        ' | ',
      )} | pack ${row.pack.calls}x ${row.pack.chars} ${row.pack.ms}ms${row.pack.has.includes(false) ? ' MISSING' : ''}`,
  );
}
fs.writeFileSync(path.join(out, `index-${only ?? 'all'}.json`), JSON.stringify(index, null, 1));
