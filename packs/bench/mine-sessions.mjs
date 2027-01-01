// Read-only: aggregates which commands agents ran and how large the outputs were. Prints totals only.
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
const [, , root, days, shard, shards, filter] = process.argv;
const cut = Date.now() - Number(days) * 864e5;
const files = [];
(function walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.name.endsWith('.jsonl')) {
      const s = fs.statSync(p);
      if (s.mtimeMs > cut) files.push([p, s.size]);
    }
  }
})(root);
files.sort((a, b) => b[1] - a[1]);
const mine = files.filter((_, i) => i % Number(shards) === Number(shard));
const cats = [
  [
    'orca help/skill',
    /orca(\.exe|\.cmd)?["']?\s+(?:[\w-]+\s+)*(--help|help|skills?)\b|orca-cli-reference|skills?[\\/].*orca.*\.md/i,
  ],
  ['orca cli', /(^|[\s;&|("'\\/])orca(\.exe|\.cmd)?["']?\s+[a-z]/i],
  ['gh run log', /gh\s+run\s+view[^|;]*--log|actions\/jobs\/[^ ]*\/logs|gh\s+run\s+download/i],
  ['gh pr diff', /gh\s+pr\s+diff|pulls\/\d+\/files|\.diff\b.*gh|gh.*\.diff\b/i],
  ['gh pr view/comments', /gh\s+pr\s+view|pulls\/\d+\/(comments|reviews)|issues\/\d+\/comments/i],
  [
    'gh checks/queue/run list',
    /gh\s+pr\s+(checks|status|list)|check-runs|mergeQueue|merge_queue|gh\s+run\s+(list|view|watch)|commits\/[^ ]*\/status|actions\/runs/i,
  ],
  ['gh issue', /gh\s+issue|\/issues\//i],
  ['gh other', /(^|[\s;&|("'])gh(\.exe)?\s+[a-z]/i],
  ['test run', /pytest|unittest|npm\s+(run\s+)?test|vitest|node\s+--test/i],
  ['git diff/show', /git\s+(-C\s+\S+\s+)?(diff|show)\b/i],
  ['git grep/rg/Select-String', /\brg(\.exe)?\s|git\s+(-C\s+\S+\s+)?grep|Select-String|\bgrep\b|findstr/i],
  ['file read', /Get-Content|\bcat\s|\bsed\s+-n|\bhead\s|\btail\s|\bgc\s|ReadAllText|read_text/i],
  ['git other', /\bgit\s/i],
];
const detail = process.argv[7];
const dt = {};
const split = { worker: {}, lead: {} };
const st = {};
const tok = {};
let sessions = 0,
  calls = 0;
const big = {};
const add = (c, n, carry) => {
  const s = (st[c] ??= { n: 0, chars: 0, carry: 0, over4k: 0 });
  s.n++;
  s.chars += n;
  s.carry += n * carry;
  if (n > 16000) s.over4k++;
};
const shape = [];
const group = {};
const sizes = [];
function norm(a, cat) {
  let x = a.replace(/\\\\/g, '\\').replace(/\\"/g, '"').replace(/\\n/g, ' ; ');
  if (cat.startsWith('orca')) {
    const m = [
      ...x.matchAll(
        /orca(?:-cli-reference[\w.-]*|[\w.]*(?:\.exe|\.cmd)?["'`]?(?:\s+[a-z][a-z-]{2,}){0,3}(?:\s+--(?:help|full|json|section|topic))*)|[\w-]+[\\/](?:SKILL|[\w-]+)\.md/gi,
      ),
    ].map((m) => m[0].toLowerCase().replace(/["'`]/g, '').slice(0, 60));
    return [...new Set(m)].slice(0, 3).join(' + ') || '?';
  }
  x = x.replace(/^\s*\{?"?(cmd|command|script)"?:\s*"?/, '');
  const m = x.match(/^[\s;&$({\["']*([\w.:\\/-]+)(?:\s+([a-z-]+))?/i);
  return m ? (m[1].split(/[\\/]/).pop() + ' ' + (m[2] ?? '')).slice(0, 50) : '?';
}
const txt = (o) =>
  typeof o === 'string'
    ? o
    : Array.isArray(o)
      ? o.map((x) => x.text ?? (x.type === 'image' ? '' : JSON.stringify(x))).join('')
      : o == null
        ? ''
        : JSON.stringify(o);
for (const [f, size] of mine) {
  const pend = new Map(),
    outs = [];
  let turn = 0,
    match = !filter,
    head = 0;
  const rl = readline.createInterface({ input: fs.createReadStream(f, { highWaterMark: 1 << 20 }) });
  for await (const line of rl) {
    if (!match && head++ < 40 && new RegExp(filter, 'i').test(line)) match = true;
    if (!match && head > 40) break;
    if (line.length > 3e6) continue;
    if (!/function_call|custom_tool|tool_use|tool_result|token_count|"usage"/.test(line)) continue;
    let j;
    try {
      j = JSON.parse(line);
    } catch {
      continue;
    }
    const p = j.payload;
    if (p) {
      if (p.type === 'token_count') {
        turn++;
        const u = p.info?.last_token_usage;
        // Summed per request: the cumulative total can include history inherited from a parent session.
        if (u) {
          const k = (tok[f] ??= ['codex', 0, 0, 0, 0]);
          k[1] += u.input_tokens;
          k[2] += u.cached_input_tokens;
          k[3] += u.output_tokens;
          k[4] = turn;
        }
      } else if (p.type === 'function_call' || p.type === 'custom_tool_call') {
        pend.set(p.call_id, [p.name, p.arguments ?? p.input ?? '']);
      } else if (p.type === 'function_call_output' || p.type === 'custom_tool_call_output') {
        const c = pend.get(p.call_id);
        if (c) outs.push([c, txt(p.output).length, turn]);
      }
    } else if (j.message) {
      const m = j.message;
      if (j.type === 'assistant' && m.usage && m.id) {
        const t = (tok[f] ??= ['claude', 0, 0, 0, 0, '']);
        if (t[5] !== m.id) {
          t[5] = m.id;
          t[1] +=
            m.usage.input_tokens +
            (m.usage.cache_creation_input_tokens || 0) +
            (m.usage.cache_read_input_tokens || 0);
          t[2] += m.usage.cache_read_input_tokens || 0;
          t[3] += m.usage.output_tokens || 0;
          t[4]++;
          turn++;
        }
      }
      if (Array.isArray(m.content))
        for (const b of m.content) {
          if (b.type === 'tool_use') pend.set(b.id, [b.name, JSON.stringify(b.input)]);
          else if (b.type === 'tool_result') {
            const c = pend.get(b.tool_use_id);
            if (c) outs.push([c, txt(b.content).length, turn]);
          }
        }
    }
  }
  if (!match) continue;
  sessions++;
  if (tok[f]) {
    const g = (group[turn > 150 ? 'lead' : 'worker'] ??= {
      sessions: 0,
      turns: 0,
      input: 0,
      cached: 0,
      output: 0,
    });
    g.sessions++;
    g.turns += turn;
    g.input += tok[f][1] || 0;
    g.cached += tok[f][2] || 0;
    g.output += tok[f][3] || 0;
    sizes.push([turn, Math.round((tok[f][1] || 0) / Math.max(1, turn))]);
  }
  for (const [[name, a], n, t] of outs) {
    calls++;
    let c;
    if (
      /^(Read|Grep|Glob|Edit|Write|apply_patch|TodoWrite|update_plan|Skill|ToolSearch|Agent|Task)$/.test(name)
    )
      c = 'tool:' + name;
    else if (
      /^(exec_command|shell|shell_command|Bash|PowerShell|exec|local_shell|container.exec|run_command)$/i.test(
        name,
      )
    ) {
      c = cats.find(([, r]) => r.test(a.replace(/\\"/g, '"')))?.[0] ?? 'shell other';
    } else if (/write_stdin|BashOutput|wait/.test(name)) c = 'poll output';
    else c = 'other:' + name.slice(0, 40);
    add(c, n, Math.max(0, turn - t));
    const w = split[turn > 150 ? 'lead' : 'worker'];
    const q = (w[c] ??= [0, 0, 0]);
    q[0]++;
    q[1] += n;
    q[2] += n * Math.max(1, turn - t);
    if (detail && c === detail) {
      const k = norm(a, detail);
      const d = (dt[k] ??= [0, 0, 0]);
      d[0]++;
      d[1] += n;
      d[2] += n * Math.max(0, turn - t);
    }
  }
  if (!detail) shape.push([turn, outs.length]);
}
const t = Object.values(tok).reduce(
  (a, x) => {
    a.input += x[1] || 0;
    a.cached += x[2] || 0;
    a.output += x[3] || 0;
    a.turns += x[4] || 0;
    return a;
  },
  { input: 0, cached: 0, output: 0, turns: 0 },
);
console.log(
  JSON.stringify({
    files: mine.length,
    sessions,
    calls,
    tokens: t,
    st,
    split,
    group,
    sizes,
    shape,
    top: Object.entries(dt)
      .sort((a, b) => b[1][1] - a[1][1])
      .slice(0, 120),
  }),
);
