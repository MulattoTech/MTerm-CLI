// Read-only. Replays past tool outputs through near-lossless trims and counts what each would save. Numbers only.
import fs from 'node:fs';
import os from 'node:os';
import readline from 'node:readline';
import { pathToFileURL } from 'node:url';
os.setPriority(process.pid, os.constants.priority.PRIORITY_LOW);
const { readSession } = await import(pathToFileURL('H:\\MTechLabs\\Agent-Packs\\MTerm-CLI\\packs\\bench\\runs\\collect.mjs'));
const src = fs.readFileSync(import.meta.dirname + '\\measure.mjs', 'utf8');
const catOf = new Function(src.slice(src.indexOf('const CATS'), src.indexOf('const h = ')) + 'return catOf;')();
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function room() { for (;;) { const g = os.freemem() / 2 ** 30; if (g >= 10 && !(g >= 12.5 && g <= 13.5)) return; await wait(5000); } }
// Near o200k: words, digit triples, punctuation runs, whitespace runs.
const PRE = /'(?:[sdmt]|ll|ve|re)|[^\r\n\p{L}\p{N}]?\p{L}+|\p{N}{1,3}| ?[^\s\p{L}\p{N}]+[\r\n/]*|\s*[\r\n]+|\s+(?!\S)|\s+/gu;
const tok = (s) => { let n = 0; for (const m of s.match(PRE) ?? []) { const L = m.length; n += /\p{L}/u.test(m) ? Math.max(1, Math.ceil((L - 1) / 7)) : /^\s+$/.test(m) ? 1 : Math.max(1, Math.ceil(L / 4)); } return n; };
export const STEPS = {
  ansi: (t) => t.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07]*\x07/g, '').replace(/[^\n]*\r(?!\n)/g, ''),
  blanks: (t) => t.replace(/\r\n/g, '\n').replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n'),
  ciPrefix: (t) => t.replace(/^([^\t\n]{1,80}\t[^\t\n]{1,80}\t)?\ufeff?\d{4}-\d\d-\d\dT[\d:.]+Z ?/gm, ''),
  json: (t) => { const i = t.search(/[[{]/); if (i < 0 || i > 400) return t; const j = Math.max(t.lastIndexOf('}'), t.lastIndexOf(']')); try { return t.slice(0, i) + JSON.stringify(JSON.parse(t.slice(i, j + 1))) + t.slice(j + 1); } catch { return t; } },
  repeats: (t) => { const o = []; let p = null, n = 0; const end = () => { if (n > 1) o.push(`[line above x${n}]`); }; for (const l of t.split('\n')) { if (l === p && l.trim()) { n++; continue; } end(); o.push(l); p = l; n = 1; } end(); return o.join('\n'); },
  heads: (t) => { // path:line: text -> path once
    const L = t.split('\n'), o = []; let cur = null; const re = /^(>? ?)((?:[A-Za-z]:)?[\w./\\@ -]{8,200}?\.\w{1,6}):(\d+):/;
    for (let i = 0; i < L.length; i++) { const m = L[i].match(re); if (!m) { cur = null; o.push(L[i]); continue; } const nx = L[i + 1]?.match(re); if (m[2] !== cur && nx?.[2] !== m[2]) { cur = null; o.push(L[i]); continue; } if (m[2] !== cur) { cur = m[2]; o.push(cur); } o.push(m[1] + m[3] + ':' + L[i].slice(m[0].length)); } return o.join('\n'); },
  diffMeta: (t) => /^diff --git /m.test(t) ? t.replace(/^index [0-9a-f]+\.\.[0-9a-f]+.*\n/gm, '').replace(/^diff --git a\/(.+) b\/\1\n(?:(?:new|deleted) file mode \d+\n)?(?=--- )/gm, '').replace(/^--- a\/(.+)\n\+\+\+ b\/\1$/gm, '=== $1') : t,
  pad: (t) => t.replace(/(\S) {3,}(?=\S)/g, '$1  ').replace(/^ +(\d+): /gm, '$1: '),
};
const R = {};
const rec = (k, cat, name, text, seen) => {
  const r = ((R[k] ??= {})[cat] ??= { n: 0, t: 0, s: {}, after: 0, seen: 0, cmdTrunc: 0 });
  if (text.length > 400000) text = text.slice(0, 400000);
  let t = tok(text); r.n++; r.t += t; if (/Warning: truncated output|\[output truncated|characters truncated/.test(text.slice(0, 600))) r.cmdTrunc++;
  let cur = text, b = t;
  for (const [n, f] of Object.entries(STEPS)) { const x = f(cur); if (x !== cur) { const a = tok(x); if (a < b) { r.s[n] = (r.s[n] ?? 0) + b - a; b = a; cur = x; } } }
  // runs of 8 or more lines this chat already holds
  const L = cur.split('\n'); let run = []; const flush = () => { if (run.length >= 8) r.seen += tok(run.join('\n')) - 12; run = []; };
  for (const l of L) { const x = l.trim(); if (x.length < 4 ? run.length : seen.has(x)) run.push(l); else flush(); } flush(); for (const l of L) { const x = l.trim(); if (x.length >= 4 && seen.size < 200000) seen.add(x); }
  r.after += b;
};
const S = fs.readFileSync(import.meta.dirname + '\\sessions.jsonl', 'utf8').trim().split('\n').map(JSON.parse);
const txt = (v) => typeof v === 'string' ? v : Array.isArray(v) ? v.map((x) => x?.text ?? '').join('\n') : '';
const EP = {}; // waiting episodes in Codex
let i = 0; const done = new Set();
for (const s of S) { if (done.has(s.f)) continue; done.add(s.f); i++; const every = { dsh: 60, claude: 2, codex: 15 }[s.app]; if (s.role !== 'long chat' && i % every) continue; if (process.argv[2] && s.app !== process.argv[2]) continue; if (!fs.existsSync(s.f) || fs.statSync(s.f).size > 4e7) continue; await room();
  const k = s.app + ' ' + s.role, seen = new Set(), c = {};
  if (s.app === 'dsh') { let ev; try { ev = readSession(s.f); } catch { continue; } for (const e of ev) { if (e.type === 'tool/call') c[e.data.callId] = [e.data.name, String(typeof e.data.arguments === 'string' ? e.data.arguments : JSON.stringify(e.data.arguments))]; else if (e.type === 'tool/result') { const q = c[e.data.message?.toolCallId] ?? ['', '']; rec(k, catOf(...q), q[0], txt(e.data.message?.content), seen); } } continue; }
  let ep = null, T = 0; const E = (EP[k] ??= { polls: 0, in: 0, eps: 0, totIn: 0, need: { 30: 0, 60: 0, 120: 0 }, needIn: { 30: 0, 60: 0, 120: 0 } });
  const closeEp = () => { if (ep?.polls) { E.eps++; E.polls += ep.polls; E.in += ep.in; for (const w of [30, 60, 120]) { const need = Math.min(ep.polls, Math.max(0, Math.ceil(ep.ms / 1000 / w) - 1)); E.need[w] += need; E.needIn[w] += need * ep.in / ep.polls; } } ep = null; };
  const rl = readline.createInterface({ input: fs.createReadStream(s.f), crlfDelay: Infinity });
  for await (const l of rl) { if (l.length > 4e6) continue; if (s.app === 'codex' && !/tool_call|function_call|token_count/.test(l.slice(0, 500))) continue; let j; try { j = JSON.parse(l); } catch { continue; }
    if (s.app === 'claude') { if (j.type !== 'user' && j.type !== 'assistant') continue; for (const b of Array.isArray(j.message?.content) ? j.message.content : []) { if (b.type === 'tool_use') c[b.id] = [b.name, JSON.stringify(b.input)]; if (b.type === 'tool_result') { const q = c[b.tool_use_id] ?? ['', '']; rec(k, catOf(...q), q[0], txt(b.content), seen); } } continue; }
    const p = j.payload, ts = Date.parse(j.timestamp);
    if (p.type === 'token_count') { T = p.info?.last_token_usage?.input_tokens ?? T; E.totIn += T; continue; }
    if (/_call$/.test(p.type)) { const inp = String(p.input ?? p.arguments ?? ''); c[p.call_id] = [p.name ?? '', inp]; const poll = p.name === 'wait' || /write_stdin\(/.test(inp) && !/exec_command/.test(inp) && !/chars:\s*["'`][^"'`]/.test(inp); if (poll) { ep ??= { t0: ts, polls: 0, in: 0, ms: 0 }; ep.polls++; ep.in += T; } else { closeEp(); ep = { t0: ts, polls: 0, in: 0, ms: 0 }; } }
    else if (/_output$/.test(p.type)) { const q = c[p.call_id] ?? ['', '']; if (ep) ep.ms = ts - ep.t0; rec(k, catOf(...q), q[0], txt(p.output), seen); }
  }
  closeEp();
}
for (const [k, o] of Object.entries(R)) {
  const tot = Object.values(o).reduce((a, r) => a + r.t, 0), aft = Object.values(o).reduce((a, r) => a + r.after, 0), sn = Object.values(o).reduce((a, r) => a + r.seen, 0);
  const st = {}; for (const r of Object.values(o)) for (const [n, v] of Object.entries(r.s)) st[n] = (st[n] ?? 0) + v;
  console.log(`\n## ${k}: ${(tot / 1e6).toFixed(2)}M output tokens; all trims save ${(100 * (tot - aft) / tot).toFixed(1)}%, already-in-chat runs another ${(100 * sn / tot).toFixed(1)}%. By trim: ${Object.entries(st).sort((a, b) => b[1] - a[1]).map(([n, v]) => n + ' ' + (100 * v / tot).toFixed(1) + '%').join(', ')}`);
  console.log(Object.entries(o).sort((a, b) => b[1].t - a[1].t).slice(0, 11).map(([c, r]) => `  ${c}: ${(100 * r.t / tot).toFixed(0)}% of output, avg ${Math.round(r.t / r.n)}, trims -${(100 * (r.t - r.after) / r.t).toFixed(0)}% (${Object.entries(r.s).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([n, v]) => n + ' ' + (100 * v / r.t).toFixed(0)).join(', ')}), seen -${(100 * r.seen / r.t).toFixed(0)}%, cut by app ${(100 * r.cmdTrunc / r.n).toFixed(0)}%`).join('\n'));
}
for (const [k, e] of Object.entries(EP)) if (e.eps) console.log(`\nwaits ${k}: ${e.eps} waits, ${e.polls} polls, ${(100 * e.in / e.totIn).toFixed(1)}% of all input; with waits of 30/60/120 s: ${[30, 60, 120].map((w) => `${e.need[w]} polls, ${(100 * e.needIn[w] / e.totIn).toFixed(1)}%`).join(' | ')}`);
