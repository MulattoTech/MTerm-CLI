// Read-only. How past callers used the live MTerm-CLI copy: tools, time, waits. Numbers only.
import fs from 'node:fs';
import readline from 'node:readline';
import os from 'node:os';
os.setPriority(process.pid, os.constants.priority.PRIORITY_LOW);
const d = process.env.USERPROFILE + '\\.claude-server-commander\\';
const hist = d + 'tool-history.jsonl';
const N = {}, out = {}, dur = {}; let rows = [];
if (fs.existsSync(hist)) { const L = fs.readFileSync(hist, 'utf8').trim().split('\n'); rows = L.map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean); }
console.log('history rows', rows.length, Object.keys(rows[0] ?? {}).join(','), rows[0]?.timestamp, rows.at(-1)?.timestamp);
for (const r of rows) { const k = r.toolName; N[k] = (N[k] ?? 0) + 1; (dur[k] ??= []).push(r.duration ?? 0); const t = JSON.stringify(r.output?.content ?? r.output ?? '').length; out[k] = (out[k] ?? 0) + t; }
const q = (l, p) => l.sort((a, b) => a - b)[Math.floor(l.length * p)];
for (const [k, n] of Object.entries(N).sort((a, b) => b[1] - a[1]).slice(0, 14)) console.log(k, n, 'ms median', q(dur[k], .5), 'p90', q(dur[k], .9), 'max', q(dur[k], .999));
// waits: read_process_output or empty interact after a start that was still running
const by = {}; let still = 0, polls = 0, empty = 0, woke = 0; const per = {};
for (const r of rows) { const t = JSON.stringify(r.output?.content ?? ''); if (r.toolName === 'start_process') { if (/Process is running/.test(t)) still++; const ms = r.arguments?.timeout_ms; const b = ms == null ? '-' : ms <= 5000 ? '<=5s' : ms <= 15000 ? '<=15s' : ms <= 50000 ? '<=50s' : '>50s'; by[b] = (by[b] ?? 0) + 1; } if (r.toolName === 'read_process_output') { polls++; per[r.arguments?.pid] = (per[r.arguments?.pid] ?? 0) + 1; if (/Reading 0 new lines|No output in requested/.test(t)) empty++; else if (!/completed with|finished/.test(t)) woke++; } }
console.log('start_process', N.start_process, 'still running at return', still, 'asked wait', by, '; polls', polls, 'empty', empty, 'some output but still running', woke, 'polls per waited process', q(Object.values(per), .5), q(Object.values(per), .9));
// call log: counts by month over all files
const C = {}; const T0 = Date.now(); for (const f of fs.readdirSync(d).filter((x) => /^claude_tool_call/.test(x)).sort().slice(-12)) { if (Date.now() - T0 > 40000) break; const rl = readline.createInterface({ input: fs.createReadStream(d + f) }); let last = ''; for await (const l of rl) { const m = l.match(/^(\d{4}-\d\d-\d\d)T[\d:.]+Z?\s*\|\s*(\w+)/); if (!m) continue; C[m[1]] ??= {}; const x = m[2] === 'start_process' ? 'start' : m[2] === 'read_process_output' ? 'poll' : m[2] === 'interact_with_process' ? 'interact' : 'other'; C[m[1]][x] = (C[m[1]][x] ?? 0) + 1; } }
console.log(Object.entries(C).slice(-14).map(([k, v]) => k + ' ' + JSON.stringify(v)).join('\n'));
