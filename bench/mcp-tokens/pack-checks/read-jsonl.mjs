// Reads the newest Claude or Codex transcript written since a time: usage per request, pack tools, pack calls, final words.
// node24.exe read-jsonl.mjs claude|codex ISO_TIME
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const [, , kind, since] = process.argv;
const h = os.homedir();
const roots = kind === 'claude'
  ? [path.join(h, '.claude', 'projects', process.env.CLAUDE_PROJECT_FOLDER)]
  : [path.join(h, '.codex', 'sessions', '2027'), path.join(process.env.APPDATA, 'orca')];
const files = roots.filter((r) => fs.existsSync(r)).flatMap((r) => fs.readdirSync(r, { recursive: true }).filter((f) => (kind === 'claude' ? /\.jsonl$/ : /rollout-.*\.jsonl$/).test(f)).map((f) => path.join(r, f))).filter((f) => fs.statSync(f).mtimeMs > Date.parse(since));
console.log(files.join('\n') || 'no transcript since then');
for (const f of files.slice(0, 3)) {
  const rows = fs.readFileSync(f, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const seen = new Set();
  for (const r of rows) {
    if (kind === 'claude') {
      const m = r.message;
      if (m?.usage && !seen.has(m.id)) { seen.add(m.id); const u = m.usage; console.log('REQUEST', m.model, 'input', u.input_tokens + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0), 'of it cached', u.cache_read_input_tokens, 'output', u.output_tokens); }
      for (const c of Array.isArray(m?.content) ? m.content : []) {
        if (c.type === 'tool_use') console.log('CALL', c.name, JSON.stringify(c.input).slice(0, 200));
        if (c.type === 'tool_result') console.log('ANSWER', JSON.stringify(c.content).slice(0, 260));
        if (c.type === 'text' && m.role === 'assistant') console.log('SAYS', c.text.slice(0, 900));
      }
    } else {
      const p = r.payload ?? {};
      if (r.type === 'turn_context') console.log('CONTEXT', p.model, p.approval_policy, JSON.stringify(p.sandbox_policy).slice(0, 80));
      if (p.type === 'token_count' && p.info) { const s = JSON.stringify(p.info.last_token_usage); if (!seen.has(s)) { seen.add(s); console.log('REQUEST', s); } }
      if (/function_call$|mcp_tool_call_end/.test(p.type ?? '')) console.log('CALL', p.namespace ?? '', p.name ?? p.invocation?.tool, String(p.arguments ?? '').slice(0, 200));
      if (/function_call_output$/.test(p.type ?? '')) console.log('ANSWER', JSON.stringify(p.output).slice(0, 300));
      if (p.type === 'message' && p.role === 'assistant') console.log('SAYS', JSON.stringify(p.content).slice(0, 900));
      if (p.type === 'task_complete') console.log('DONE');
    }
  }
}
