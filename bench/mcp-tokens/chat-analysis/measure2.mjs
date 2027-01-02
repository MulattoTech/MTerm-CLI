// Read-only. Where input tokens and time go in past agent chats. Prints totals by cause, never a chat's text.
// Every request re-reads the whole chat, so an item's real cost is its size times the requests that carried it ("carry").
// Growth between two requests is the real token count, shared among the items added in between by their length.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
os.setPriority(process.pid, os.constants.priority.PRIORITY_LOW);
const H = os.homedir(), here = import.meta.dirname;
const { readSession } = await import(pathToFileURL('H:\\MTechLabs\\Agent-Packs\\MTerm-CLI\\packs\\bench\\runs\\collect.mjs'));
const SINCE = { codex: '2026-12-25', claude: '2026-12-19', dsh: '2026-12-24' };
const only = process.argv[2];
const list = (root, re, since) => fs.readdirSync(root, { recursive: true }).filter((f) => re.test(f)).map((f) => path.join(root, f)).filter((f) => fs.statSync(f).mtime >= new Date(since));

const CATS = [
  ['wait or poll', /write_stdin|\bStart-Sleep\b|(^|[\s;"'&(])sleep\s+\d|run watch|--watch\b|wait_agent|TaskOutput|BashOutput|job_output|orca(\.exe)?["']?\s+[\w -]*\b(wait|check)\b|worker-wait|read_process_output/i],
  ['CI logs', /run\s+view[^|;\n]*--log|actions\/jobs\/[^\s"']*\/logs|run\s+download/i],
  ['edit', /apply_patch|^(Edit|Write|MultiEdit|edit|write|edit_file|write_file|str_replace)\b|Set-Content|edit_block/],
  ['tests', /\b(vitest|playwright|pytest|jest|node --test|tsx --test)\b|(pnpm|npm|yarn)(\.cmd)?\s+[\w\s:=-]*\btest/i],
  ['build, lint, install', /\b(tsc|eslint|prettier|typecheck|lint|turbo|vite build|next build)\b|(pnpm|npm|yarn)(\.cmd)?\s+(run\s+)?(build|install|ci|i)\b/i],
  ['git diff or show', /git\b[^|;\n]*\b(diff|show)\b/i],
  ['gh', /\bgh(\.exe)?\s+(pr|run|api|issue|repo|search|workflow)|mcp__github|github__/i],
  ['orca', /\borca(\.exe)?["']?\s/i],
  ['docker or db', /\bdocker\b|\bpsql\b/i],
  ['file read', /^(Read|read_file|read|view|cat)\b|Get-Content|\bgc\s|\bcat\s|\bsed\s+-n|\bhead\s|\btail\s|ReadAllText|readFileSync/],
  ['search or list', /^(Grep|Glob|grep|glob|list|ls)\b|\brg\b|\bgrep\b|Select-String|findstr|Get-ChildItem|\bls\b|\bdir\b|\bfind\s/],
  ['git other', /\bgit\b/],
  ['own script', /\b(python|node|pwsh|powershell)(\.exe)?\b/i],
  ['skill, plan, agents', /skill|todo|update_plan|spawn_agent|\bTask\b|ToolSearch/i],
];
const catOf = (name, input) => { const t = name + ' ' + input; for (const [c, r] of CATS) if (r.test(c === 'edit' || c === 'file read' || c === 'search or list' ? t.replace(/^(functions\.)?/, '') : t)) return c; return 'other: ' + name.slice(0, 30); };
const h = (s) => crypto.createHash('md5').update(s).digest('base64').slice(0, 11);
const seenIds = new Set();
const A = {}; // app|role -> aggregates
const agg = (k) => (A[k] ??= { sessions: 0, req: 0, input: 0, cached: 0, out: 0, base: 0, carry: {}, size: {}, n: {}, toolMs: {}, modelMs: 0, turnIn: {}, rep: {}, dupLines: 0, lineChars: 0, errCalls: 0, errTurnIn: 0, big: { '<500': [0, 0], '500-2k': [0, 0], '2k-5k': [0, 0], '5k-12k': [0, 0], '>12k': [0, 0] }, resets: 0, firsts: [], lens: [] });
const add = (o, k, v) => (o[k] = (o[k] ?? 0) + v);
const index = [];
const sess = fs.createWriteStream(here + '\\sessions.jsonl', { flags: only ? 'a' : 'w' });

function finish(app, f, S) {
  // S.ev: {k:'req',T,c,o,ts} | {k:'call',id,name,input,ts} | {k:'res',id,text,ts,err} | {k:'msg',chars}
  const useRec = S.ev.some((e) => e.k === 'req' && e.src === 'rec');
  const ev = S.ev.filter((e) => e.k !== 'req' || !useRec || e.src === 'rec');
  const reqs = ev.filter((e) => e.k === 'req');
  if (!reqs.length) return;
  const role = S.worker ? 'worker' : reqs.length > 150 ? 'long chat' : 'other';
  const a = agg(app + ' | ' + role);
  a.sessions++; a.lens.push(reqs.length); a.firsts.push(reqs[0].T);
  const calls = {}, open = []; let prev = null, pend = [], epoch = [], baseT = 0, lastTs = 0;
  const seenOut = new Map(), lines = new Set();
  const flush = () => { for (const it of epoch) { const n = it.left; add(a.carry, it.cat, it.tok * n); if (it.tok * n > 60000 && it.id) index.push({ app, role, f, id: it.id, cat: it.cat, tok: Math.round(it.tok), carry: Math.round(it.tok * n), cmd: it.cmd }); } epoch = []; };
  let inSum = 0;
  for (const e of ev) {
    if (e.k === 'call') { calls[e.id] = e; pend.push({ cat: 'agent\'s own text and commands', ch: e.ich }); add(a.turnIn, e.cat, (prev?.T ?? 0) / 1); e.turnT = prev?.T ?? 0; if (e.ts && lastTs && e.ts >= lastTs && e.ts - lastTs < 1.8e6) { a.modelMs += e.ts - lastTs; } if (e.ts) lastTs = e.ts; }
    else if (e.k === 'res') {
      const c = calls[e.id] ?? { cat: 'other', name: '', input: '' };
      add(a.n, c.cat, 1); const ch = e.ch;
      pend.push({ cat: c.cat, ch, id: e.id, cmd: (c.name + ' ' + c.input).replace(/\s+/g, ' ').slice(0, 400), tokBox: true });
      if (e.ts && c.ts && e.ts >= c.ts) add(a.toolMs, c.cat, Math.min(e.ts - c.ts, 7.2e6));
      if (e.ts) lastTs = e.ts;
      const oh = e.oh;
      if (seenOut.has(oh) && ch > 300) { add(a.rep, c.cat + ' same output', ch / 4); } seenOut.set(oh, 1);
      a.lineChars += e.lc; a.dupLines += e.dl;
      if (e.bad) { a.errCalls++; a.errTurnIn += c.turnT ?? 0; }
    } else if (e.k === 'msg') pend.push({ cat: e.cat, ch: e.chars });
    else if (e.k === 'req') {
      a.req++; a.input += e.T; a.cached += e.c; a.out += e.o; inSum += e.T;
      if (!prev || e.T < prev.T * 0.7) { if (prev) a.resets++; flush(); baseT = e.T; }
      else { const g = Math.max(0, e.T - prev.T), tot = pend.reduce((x, p) => x + p.ch, 0);
        for (const it of epoch) it.left++;
        if (g && tot) for (const p of pend) { const tok = g * p.ch / tot; epoch.push({ ...p, tok, left: 1 });
          if (p.tokBox) { add(a.size, p.cat, tok); const b = tok < 500 ? '<500' : tok < 2000 ? '500-2k' : tok < 5000 ? '2k-5k' : tok < 12000 ? '5k-12k' : '>12k'; a.big[b][0]++; a.big[b][1] += tok; } }
        else if (g) epoch.push({ cat: 'unexplained growth', tok: g, left: 1 }); }
      a.base += baseT; pend = []; prev = e;
      if (e.ts && lastTs && e.ts > lastTs && e.ts - lastTs < 1.8e6) a.modelMs += e.ts - lastTs; if (e.ts) lastTs = Math.max(lastTs, e.ts);
    }
  }
  flush();
  sess.write(JSON.stringify({ app, role, f, reqs: reqs.length, first: reqs[0].T, input: inSum, max: Math.max(...reqs.map((r) => r.T)), cwd: S.cwd, model: S.model, day: S.day }) + '\n');
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function room() { for (;;) { const g = os.freemem() / 2 ** 30; if (g >= 10 && !(g >= 12.5 && g <= 13.5)) return; await wait(5000); } }
function slimRes(S, e) { const t = e.text; e.ch = t.length; e.oh = h(t); e.bad = e.err || /(exit(ed)? (with )?code:? ?[1-9]|Exit code [1-9]|Process exited with code [1-9])/.test(t.slice(0, 400)); S.lines ??= new Set(); e.lc = 0; e.dl = 0; for (const l of t.split('\n')) { const x = l.trim(); if (x.length < 25) continue; e.lc += x.length; const lh = h(x); if (S.lines.has(lh)) e.dl += x.length; else if (S.lines.size < 400000) S.lines.add(lh); } delete e.text; S.ev.push(e); }
function slimCall(S, e) { e.cat = catOf(e.name, e.input); e.ich = e.input.length; e.key = h(e.name + e.input); e.input = Buffer.from(e.input.slice(0, 400)).toString(); S.ev.push(e); }
const txt = (v) => typeof v === 'string' ? v : Array.isArray(v) ? v.map((x) => x?.text ?? (typeof x?.content === 'string' ? x.content : '') ?? '').join('\n') : v == null ? '' : v.text ?? JSON.stringify(v);

async function jl(f, fn) { const rl = readline.createInterface({ input: fs.createReadStream(f), crlfDelay: Infinity }); for await (const l of rl) { let j; try { j = JSON.parse(l); } catch { continue; } fn(j); } }

async function codex(f) {
  const S = { ev: [], worker: false }; let lastTot = -1;
  await jl(f, (j) => {
    const p = j.payload ?? {}, ts = Date.parse(j.timestamp);
    if (j.type === 'session_meta') { S.cwd ??= p.cwd; S.day ??= j.timestamp?.slice(0, 10); }
    if (j.type === 'turn_context') S.model = p.model;
    if (j.type === 'token_usage_record') { if (seenIds.has(p.response_id)) return; seenIds.add(p.response_id); const u = p.usage; S.ev.push({ k: 'req', src: 'rec', T: u.input_tokens, c: u.cached_input_tokens, o: u.output_tokens, ts }); }
    if (j.type === 'event_msg' && p.type === 'token_count' && p.info?.last_token_usage) { const t = p.info.total_token_usage?.total_tokens; if (t === lastTot) return; lastTot = t; const u = p.info.last_token_usage; S.ev.push({ k: 'req', src: 'tc', T: u.input_tokens, c: u.cached_input_tokens, o: u.output_tokens, ts }); }
    if (j.type !== 'response_item') return;
    if (p.id && /call|reasoning|message/.test(p.type)) { const k = p.id + p.type; if (seenIds.has(k)) return; seenIds.add(k); }
    if (/_call$/.test(p.type)) slimCall(S, { k: 'call', id: p.call_id ?? p.id, name: p.name ?? p.type, input: String(p.input ?? p.arguments ?? JSON.stringify(p.action ?? '')), ts });
    else if (/_call_output$/.test(p.type)) { const o = txt(p.output); slimRes(S, { k: 'res', id: p.call_id, text: o, ts }); }
    else if (p.type === 'message') { const t = txt(p.content); if (p.role === 'user' && /You are a dispatched worker/.test(t)) S.worker = true; S.ev.push({ k: 'msg', cat: p.role === 'assistant' ? 'agent\'s own text and commands' : 'instructions and messages', chars: t.length }); }
    else if (p.type === 'reasoning') S.ev.push({ k: 'msg', cat: 'reasoning', chars: (p.encrypted_content?.length ?? 0) * 0.6 });
  });
  finish('codex', f, S);
}
async function claude(f) {
  const S = { ev: [], worker: false };
  await jl(f, (j) => {
    const ts = Date.parse(j.timestamp), m = j.message;
    if (j.type !== 'assistant' && j.type !== 'user' && j.type !== 'attachment') return;
    S.cwd ??= j.cwd; S.day ??= j.timestamp?.slice(0, 10);
    if (j.uuid) { if (seenIds.has(j.uuid)) return; seenIds.add(j.uuid); }
    if (j.type === 'attachment') { S.ev.push({ k: 'msg', cat: 'instructions and messages', chars: txt(j.attachment?.content).length }); return; }
    if (j.type === 'assistant') {
      S.model ??= m.model; const u = m.usage;
      if (u && !seenIds.has(m.id)) { seenIds.add(m.id); S.ev.push({ k: 'req', src: 'x', T: u.input_tokens + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0), c: u.cache_read_input_tokens ?? 0, o: u.output_tokens, ts }); }
      for (const b of Array.isArray(m.content) ? m.content : []) { if (b.type === 'tool_use') slimCall(S, { k: 'call', id: b.id, name: b.name, input: JSON.stringify(b.input).replace(/\\\\/g, '\\'), ts }); else if (b.type === 'text') S.ev.push({ k: 'msg', cat: 'agent\'s own text and commands', chars: b.text.length }); else if (b.type === 'thinking') S.ev.push({ k: 'msg', cat: 'reasoning', chars: (b.signature?.length ?? 0) * 0.6 }); }
    } else {
      const c = m.content;
      if (typeof c === 'string') { if (/You are a dispatched worker/.test(c)) S.worker = true; S.ev.push({ k: 'msg', cat: 'instructions and messages', chars: c.length }); }
      else for (const b of c ?? []) { if (b.type === 'tool_result') slimRes(S, { k: 'res', id: b.tool_use_id, text: txt(b.content), ts, err: b.is_error }); else if (b.type === 'text') { if (/You are a dispatched worker/.test(b.text)) S.worker = true; S.ev.push({ k: 'msg', cat: 'instructions and messages', chars: b.text.length }); } }
    }
  });
  finish('claude', f, S);
}
function dsh(f) {
  const S = { ev: [], worker: false }; let evs; try { evs = readSession(f); } catch { return; }
  for (const e of evs) { const d = e.data ?? {}, ts = e.time;
    if (e.type === 'session') { S.cwd = e.cwd; S.day = new Date(e.createdAt).toISOString().slice(0, 10); }
    else if (e.type === 'request/header') S.model ??= d.header.config?.model;
    else if (e.type === 'assistant/message') { const u = d.usage; if (u) S.ev.push({ k: 'req', src: 'x', T: u.inputTokens + (u.cacheReadTokens ?? 0) + (u.cacheWriteTokens ?? 0), c: u.cacheReadTokens ?? 0, o: u.outputTokens, ts }); for (const b of d.message?.content ?? []) if (b.text) S.ev.push({ k: 'msg', cat: b.type === 'text' ? 'agent\'s own text and commands' : 'reasoning', chars: b.text.length }); }
    else if (e.type === 'tool/call') slimCall(S, { k: 'call', id: d.callId, name: d.name, input: typeof d.arguments === 'string' ? d.arguments.replace(/\\\\/g, '\\') : JSON.stringify(d.arguments), ts });
    else if (e.type === 'tool/result') slimRes(S, { k: 'res', id: d.message?.toolCallId, text: txt(d.message?.content), ts, err: d.message?.isError });
    else if (e.type === 'user/message') { const t = txt(d.content); if (/You are a dispatched worker/.test(t)) S.worker = true; S.ev.push({ k: 'msg', cat: 'instructions and messages', chars: t.length }); } }
  finish('dsh', f, S);
}
const T0 = Date.now();
if (!only || only === 'claude') for (const f of list(H + '\\.claude\\projects', /\.jsonl$/, SINCE.claude)) await claude(f);
if (!only || only === 'dsh') for (const f of list(H + '\\.dsh\\sessions', /\.zstd$/, SINCE.dsh)) dsh(f);
if (!only || only === 'codex') { let i = 0; for (const f of list(H + '\\.codex\\sessions', /\.jsonl$/, SINCE.codex)) { await room(); await codex(f); if (++i % 300 === 0) console.log(i, Math.round((Date.now() - T0) / 1000) + 's', Math.round(process.memoryUsage().rss / 1e6) + 'MB'); } }
index.sort((a, b) => b.carry - a.carry); fs.writeFileSync(here + `\\index${only ? '-' + only : ''}.jsonl`, index.slice(0, 20000).map((x) => JSON.stringify(x)).join('\n'));
fs.writeFileSync(here + `\\agg${only ? '-' + only : ''}.json`, JSON.stringify(A));
const M = (x) => (x / 1e6).toFixed(1) + 'M', P = (x, t) => (100 * x / t).toFixed(1) + '%', med = (l) => l.sort((a, b) => a - b)[l.length >> 1];
const top = (o, t, n = 14) => Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => `${k} ${P(v, t)}`).join('; ');
for (const [k, a] of Object.entries(A).sort((x, y) => y[1].input - x[1].input)) {
  console.log(`\n## ${k}: ${a.sessions} chats, ${a.req} requests (median ${med(a.lens)}), input ${M(a.input)} (cached ${P(a.cached, a.input)}), out ${M(a.out)}, first request median ${med(a.firsts)}, resets ${a.resets}`);
  console.log(`carry share of input: start of chat ${P(a.base, a.input)}; ${top(a.carry, a.input)}`);
  const sz = Object.values(a.size).reduce((x, y) => x + y, 0), tm = Object.values(a.toolMs).reduce((x, y) => x + y, 0);
  console.log(`new output tokens ${M(sz)}: ${top(a.size, sz)}`);
  console.log(`calls: ${Object.entries(a.n).sort((x, y) => y[1] - x[1]).slice(0, 12).map(([c, v]) => c + ' ' + v).join('; ')}`);
  console.log(`time: tools ${(tm / 3.6e6).toFixed(1)}h, model ${(a.modelMs / 3.6e6).toFixed(1)}h; tools: ${top(a.toolMs, tm)}`);
  console.log(`requests by what the agent did next: ${top(a.turnIn, Object.values(a.turnIn).reduce((x, y) => x + y, 0))}`);
  console.log(`by size: ${Object.entries(a.big).map(([b, [n, t]]) => `${b}: ${n} calls ${P(t, sz)}`).join('; ')}`);
  console.log(`lines already seen in the same chat ${P(a.dupLines, a.lineChars)}; exact repeats ${top(a.rep, sz, 5)}; failed calls ${a.errCalls}, their requests ${P(a.errTurnIn, a.input)}`);
}
console.log('done', Math.round((Date.now() - T0) / 1000) + 's');
