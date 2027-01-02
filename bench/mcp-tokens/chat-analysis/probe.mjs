// Read-only. Tool durations in DeepSeek chats, and polling habits in Codex chats. Numbers and tool names only.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { pathToFileURL } from 'node:url';
os.setPriority(process.pid, os.constants.priority.PRIORITY_LOW);
const { readSession } = await import(pathToFileURL('H:\\MTechLabs\\Agent-Packs\\MTerm-CLI\\packs\\bench\\runs\\collect.mjs'));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function room() { for (;;) { const g = os.freemem() / 2 ** 30; if (g >= 10 && !(g >= 12.5 && g <= 13.5)) return; await wait(5000); } }
const S = fs.readFileSync(import.meta.dirname + '\\sessions.jsonl', 'utf8').trim().split('\n').map(JSON.parse);
const q = (l, p) => l.sort((a, b) => a - b)[Math.min(l.length - 1, Math.floor(l.length * p))] ?? 0;
if (process.argv[2] === 'dsh') {
  const d = {}, day = {}, over = {}, big = []; let i = 0;
  const wall = [], modelW = [];
  for (const s of S.filter((x) => x.app === 'dsh' && x.role === 'worker')) {
    if (i++ % 20 === 0) await room();
    let ev; try { ev = readSession(s.f); } catch { continue; }
    const c = {}; const iv = [];
    for (const e of ev) {
      if (e.type === 'tool/call') c[e.data.callId] = [e.data.name, e.time, e.data.arguments];
      if (e.type === 'tool/result') { const k = c[e.data.message?.toolCallId]; if (!k) continue; const ms = e.time - k[1]; (d[k[0]] ??= []).push(ms); iv.push([k[1], e.time]); const D = new Date(e.time).toISOString().slice(5, 10); day[D] ??= [0, 0]; day[D][0]++; day[D][1] += ms; if (ms > 600000) { over[k[0]] = (over[k[0]] ?? 0) + 1; if (big.length < 4000) big.push([ms, k[0], s.f.slice(-60), new Date(k[1]).toISOString(), new Date(e.time).toISOString()]); } }
    }
    // real waiting time: overlapping calls counted once
    iv.sort((a, b) => a[0] - b[0]); let t = 0, end = 0; for (const [a, b] of iv) { if (b <= end) continue; t += b - Math.max(a, end); end = b; } wall.push(t); const ts = ev.map((e) => e.time).filter(Number.isFinite); modelW.push(ts.at(-1) - ts[0] - t);
  }
  for (const [k, l] of Object.entries(d).sort((a, b) => b[1].reduce((x, y) => x + y, 0) - a[1].reduce((x, y) => x + y, 0)).slice(0, 12)) console.log(k, l.length, 'sum h', (l.reduce((x, y) => x + y, 0) / 3.6e6).toFixed(1), 'median ms', q(l, .5), 'p90', q(l, .9), 'p99', q(l, .99), 'max', q(l, 1));
  console.log('days', Object.entries(day).sort().map(([k, [n, t]]) => `${k}: ${n} calls ${(t / 3.6e6).toFixed(0)}h`).join('; '));
  console.log('over 10 min', over); big.sort((a, b) => b[0] - a[0]); console.log(big.slice(0, 5).map((x) => x.join(' ')).join('\n'));
  const starts = {}; for (const b of big) { const k = b[4].slice(0, 15); starts[k] = (starts[k] ?? 0) + 1; } console.log('results of >10 min calls arrive at', Object.entries(starts).sort((a, b) => b[1] - a[1]).slice(0, 10));
  const sum = (l) => (l.reduce((x, y) => x + y, 0) / 3.6e6).toFixed(0);
  console.log('per chat tool wall: median s', q(wall, .5) / 1000, 'p90', q(wall, .9) / 1000, 'total h', sum(wall), '; rest median s', q(modelW, .5) / 1000, 'p90', q(modelW, .9) / 1000, 'total h', sum(modelW));
} else {
  // Codex: what polls wait for
  const R = {}; 
  for (const s of S.filter((x) => x.app === 'codex').slice(-2200)) {
    await room();
    const r = (R[s.role] ??= { polls: 0, runs: [], yield: {}, after: {}, reqAt: 0, waitMs: 0, empty: 0, first: {}, execY: {}, shapes: {} });
    let last = '', run = 0, lastT = 0; const call = {};
    const rl = readline.createInterface({ input: fs.createReadStream(s.f), crlfDelay: Infinity });
    for await (const l of rl) {
      if (l.length > 3e6 || !/custom_tool_call|function_call|token_count/.test(l)) continue;
      let j; try { j = JSON.parse(l); } catch { continue; } const p = j.payload;
      if (p?.type === 'token_count') { lastT = p.info?.last_token_usage?.input_tokens ?? lastT; continue; }
      if (/_call$/.test(p?.type ?? '')) {
        const inp = String(p.input ?? p.arguments ?? ''); const t = p.name + ' ' + inp;
        const poll = p.name === 'wait' || p.name === 'sleep' || /write_stdin/.test(t) && !/exec_command/.test(t) || /wait_agent|clock__sleep|tools\.wait/.test(t) && !/exec_command/.test(t);
        const sh = p.name + ':' + [...new Set([...inp.matchAll(/tools\.(\w+)/g)].map((m) => m[1]))].join('+'); r.shapes[sh.slice(0, 60)] = (r.shapes[sh.slice(0, 60)] ?? 0) + 1;
        const y = inp.match(/yield_time_ms["']?\s*[:=]\s*(\d+)/)?.[1];
        if (poll) { r.polls++; run++; r.reqAt += lastT; r.yield[y ?? '-'] = (r.yield[y ?? '-'] ?? 0) + 1; if (run === 1) { const w = last.match(/\b(vitest|playwright|docker|pnpm|npm|gh|git|orca|codex|python|node|tsc|eslint|psql)\b/i)?.[1]?.toLowerCase() ?? 'other'; r.after[w] = (r.after[w] ?? 0) + 1; } call[p.call_id] = Date.parse(j.timestamp); }
        else { if (run) r.runs.push(run); run = 0; last = inp; if (/exec_command/.test(t)) r.execY[y ?? '-'] = (r.execY[y ?? '-'] ?? 0) + 1; }
      } else if (/_output$/.test(p?.type ?? '') && call[p.call_id]) { r.waitMs += Date.parse(j.timestamp) - call[p.call_id]; }
    }
  }
  const top = (o, n = 10) => Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, n).map((x) => x.join('=')).join(' ');
  for (const [k, r] of Object.entries(R)) console.log(`\n${k}: polls ${r.polls}, input re-read by them ${(r.reqAt / 1e6).toFixed(0)}M, waited ${(r.waitMs / 3.6e6).toFixed(1)}h; polls in a row median ${q(r.runs, .5)} p90 ${q(r.runs, .9)} max ${q(r.runs, 1)}\n poll wait set ${top(r.yield)}\n first wait set ${top(r.execY)}\n waited for ${top(r.after)}\n shapes ${top(r.shapes, 16)}`);
}
