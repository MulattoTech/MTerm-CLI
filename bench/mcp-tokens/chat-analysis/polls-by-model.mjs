// Read-only. Which Codex models waited in 1-second steps, and when. Counts only.
import fs from 'node:fs';
import os from 'node:os';
import readline from 'node:readline';
os.setPriority(process.pid, os.constants.priority.PRIORITY_LOW);
const S = fs.readFileSync(import.meta.dirname + '\\sessions.jsonl', 'utf8').trim().split('\n').map(JSON.parse).filter((x) => x.app === 'codex');
const R = {}, D = {}, seen = new Set(), T0 = Date.now();
for (const s of S) { if (seen.has(s.f) || !fs.existsSync(s.f)) continue; seen.add(s.f); while (os.freemem() / 2 ** 30 < 10 || (os.freemem() / 2 ** 30 > 12.5 && os.freemem() / 2 ** 30 < 13.5)) await new Promise((r) => setTimeout(r, 3000)); if (Date.now() - T0 > 100000) { console.log('time limit'); break; }
  let model = s.model, T = 0;
  for await (const l of readline.createInterface({ input: fs.createReadStream(s.f), crlfDelay: Infinity })) { if (l.length > 3e6 || !/tool_call"|function_call"|token_count|turn_context/.test(l.slice(0, 400))) continue; let j; try { j = JSON.parse(l); } catch { continue; } const p = j.payload;
    if (j.type === 'turn_context') { model = p.model; continue; } if (p.type === 'token_count') { T = p.info?.last_token_usage?.input_tokens ?? T; const r = (R[s.role + ' ' + model] ??= { polls: 0, one: 0, oneIn: 0, pollIn: 0, all: 0 }); r.all += T; continue; }
    const inp = String(p.input ?? p.arguments ?? ''); if (!(p.name === 'wait' || /write_stdin\(/.test(inp) && !/exec_command/.test(inp))) continue;
    const y = Number(inp.match(/yield_time_ms["']?\s*[:=]\s*(\d+)/)?.[1] ?? 0), r = (R[s.role + ' ' + model] ??= { polls: 0, one: 0, oneIn: 0, pollIn: 0, all: 0 }), d = (D[j.timestamp.slice(5, 10)] ??= [0, 0]);
    r.polls++; r.pollIn += T; d[0]++; if (y && y <= 2000) { r.one++; r.oneIn += T; d[1]++; } } }
for (const [k, r] of Object.entries(R).sort((a, b) => b[1].all - a[1].all).slice(0, 9)) console.log(`${k}: ${(r.all / 1e6).toFixed(0)}M input, ${r.polls} checks (${(100 * r.pollIn / r.all).toFixed(1)}% of input), ${r.one} at 1-2 s (${(100 * r.oneIn / r.all).toFixed(1)}%)`);
console.log(Object.entries(D).sort().map(([k, [a, b]]) => `${k}: ${b}/${a}`).join('  '));
