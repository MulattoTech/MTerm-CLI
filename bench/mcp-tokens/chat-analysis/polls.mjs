// Read-only. Shows short samples of polling sequences in Codex chats, and hook cost in Claude chats.
import fs from 'node:fs';
const S = fs.readFileSync(import.meta.dirname + '\\sessions.jsonl', 'utf8').trim().split('\n').map(JSON.parse).filter((x) => x.app === 'codex');
const show = (s, from, n) => {
  const calls = []; let T = 0;
  for (const l of fs.readFileSync(s.f, 'utf8').split('\n')) { if (!/tool_call|function_call|token_count/.test(l.slice(0, 400))) continue; let j; try { j = JSON.parse(l); } catch { continue; } const p = j.payload; if (p.type === 'token_count') T = p.info?.last_token_usage?.input_tokens; else if (/_call$/.test(p.type)) calls.push(`${j.timestamp.slice(11, 19)} T=${T} ${p.name}: ${String(p.input ?? p.arguments).replace(/\s+/g, ' ').slice(0, 230)}`); else if (/_output$/.test(p.type)) { const o = Array.isArray(p.output) ? p.output.map((x) => x.text).join('|') : String(p.output); calls.push(`   ${j.timestamp.slice(11, 19)} -> ${o.length} ch: ${o.replace(/\s+/g, ' ').slice(0, 130)}`); } }
  const i = calls.findIndex((c, k) => k > from && /: wait|name: wait|^\d.* wait:/.test(c) ); console.log('\n==', s.role, s.reqs, s.day, s.model); console.log(calls.slice(Math.max(0, i - 6), i + n).join('\n'));
};
const lc = S.filter((x) => x.role === 'long chat' && fs.statSync(x.f).size < 9e7); show(lc.at(-1), 300, 16); show(lc.at(-2), 200, 12);
const w = S.filter((x) => x.role === 'worker' && x.reqs > 40 && x.reqs < 150); for (const k of [20, 120, 220]) if (w[k]) show(w[k], 10, 10);
