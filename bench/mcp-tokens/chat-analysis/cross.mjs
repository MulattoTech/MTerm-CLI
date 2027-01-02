// Read-only. What many worker chats read again: the same file, and how soon. Also how many calls come before the first edit.
import fs from 'node:fs';
import os from 'node:os';
import { pathToFileURL } from 'node:url';
os.setPriority(process.pid, os.constants.priority.PRIORITY_LOW);
const { readSession } = await import(pathToFileURL('H:\\MTechLabs\\Agent-Packs\\MTerm-CLI\\packs\\bench\\runs\\collect.mjs'));
const app = process.argv[2], every = Number(process.argv[3] ?? 1);
const S = fs.readFileSync(import.meta.dirname + '\\sessions.jsonl', 'utf8').trim().split('\n').map(JSON.parse).filter((x) => x.app === app && x.role === 'worker');
const txt = (v) => typeof v === 'string' ? v : Array.isArray(v) ? v.map((x) => x?.text ?? '').join('\n') : '';
const F = {}; let chats = 0, totT = 0, before = [], calls1 = 0, callsN = 0, reqN = 0, batch = {}; const done = new Set(), T0 = Date.now();
const FILE = /((?:[A-Za-z]:[\\/]{1,2})?(?:[\w.@$:~-]+[\\/]{1,2})*[\w.@-]+\.(?:md|py|ts|tsx|json|ya?ml|toml|txt|mjs|js|ps1|sql|lock))\b/g;
for (let i = 0; i < S.length; i += every) { const s = S[i]; if (done.has(s.f) || !fs.existsSync(s.f) || fs.statSync(s.f).size > 2.5e7) continue; done.add(s.f); if (Date.now() - T0 > 55000) break;
  const ev = []; // [kind, payload, T]
  let T = 0;
  if (app === 'dsh') { let e; try { e = readSession(s.f); } catch { continue; } for (const x of e) { if (x.type === 'assistant/message' && x.data.usage) ev.push(['r', x.data.usage.inputTokens + (x.data.usage.cacheReadTokens ?? 0)]); if (x.type === 'tool/call') ev.push(['c', x.data.callId, x.data.name, String(x.data.arguments)]); if (x.type === 'tool/result') ev.push(['o', x.data.message?.toolCallId, txt(x.data.message?.content).length]); } }
  else for (const l of fs.readFileSync(s.f, 'utf8').split('\n')) { if (app === 'codex' && !/tool_call|function_call|token_count/.test(l.slice(0, 400))) continue; let j; try { j = JSON.parse(l); } catch { continue; }
    if (app === 'codex') { const p = j.payload; if (p.type === 'token_count' && p.info?.last_token_usage) ev.push(['r', p.info.last_token_usage.input_tokens]); else if (/_call$/.test(p.type)) ev.push(['c', p.call_id, p.name, String(p.input ?? p.arguments)]); else if (/_output$/.test(p.type)) ev.push(['o', p.call_id, txt(p.output).length]); }
    else if (j.type === 'assistant' || j.type === 'user') { if (j.type === 'assistant') { const id = j.message.id; if (id !== T) { T = id; const u = j.message.usage; ev.push(['r', u.input_tokens + u.cache_creation_input_tokens + u.cache_read_input_tokens]); } } for (const b of Array.isArray(j.message.content) ? j.message.content : []) { if (b.type === 'tool_use') ev.push(['c', b.id, b.name, JSON.stringify(b.input)]); if (b.type === 'tool_result') ev.push(['o', b.tool_use_id, txt(b.content).length]); } } }
  chats++; const c = {}; const R = ev.filter((e) => e[0] === 'r').length; let r = 0, edited = false, nb = 0, per = 0;
  for (const e of ev) { if (e[0] === 'r') { r++; totT += e[1]; if (per) { batch[Math.min(per, 6)] = (batch[Math.min(per, 6)] ?? 0) + 1; } per = 0; continue; }
    if (e[0] === 'c') { per++; c[e[1]] = e; const t = e[2] + ' ' + e[3]; if (!edited && /apply_patch|Edit\b|Write\b|"?edit"?|git commit/.test(t)) { edited = true; before.push(nb); } nb++; continue; }
    const q = c[e[1]]; if (!q || e[2] < 200) continue; const names = [...new Set([...q[3].matchAll(FILE)].map((m) => m[1].replace(/\\\\|\\/g, '/').replace(/^.*\/workspaces\/[^/]+\/[^/]+\//, '').replace(/^[A-Z]:\//i, '')))].slice(0, 12);
    if (!/Get-Content|\bcat\b|^Read|^read|\bsed\b|ReadAll|\bgc\b|head|tail/.test(q[2] + ' ' + q[3])) continue;
    for (const n of names) { const f = (F[n] ??= { chats: new Set(), n: 0, tok: 0, carry: 0, at: 0 }); f.chats.add(i); f.n++; const t = e[2] / 4 / names.length; f.tok += t; f.carry += t * (R - r); f.at += r; } }
}
const L = Object.entries(F).filter(([, f]) => f.chats.size >= Math.max(3, chats * 0.04)).sort((a, b) => b[1].carry - a[1].carry).slice(0, 22);
console.log(`${app}: ${chats} worker chats, input ${(totT / 1e6).toFixed(0)}M; calls before the first edit: median ${before.sort((a, b) => a - b)[before.length >> 1]}; calls per request ${JSON.stringify(batch)}`);
for (const [n, f] of L) console.log(`  ${n}: ${(100 * f.chats.size / chats).toFixed(0)}% of chats, ${(f.n / f.chats.size).toFixed(1)}x each, ${Math.round(f.tok / f.n)} tokens a read, ${(100 * f.carry / totT).toFixed(2)}% of input, at request ${Math.round(f.at / f.n)}`);
