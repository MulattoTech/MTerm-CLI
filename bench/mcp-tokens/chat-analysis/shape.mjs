// Read-only. Prints the shape of agent chat logs (types, keys, sizes), not their text.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
os.setPriority(process.pid, os.constants.priority.PRIORITY_LOW);
const H = os.homedir();
const list = (root, re) => fs.readdirSync(root, { recursive: true }).filter((f) => re.test(f)).map((f) => path.join(root, f)).map((f) => ({ f, s: fs.statSync(f) }));
const sets = { codex: list(H + '\\.codex\\sessions', /\.jsonl(\.zst)?$/), claude: list(H + '\\.claude\\projects', /\.jsonl$/), dsh: list(H + '\\.dsh\\sessions', /\.zstd$/) };
const shape = (v, d = 0) => v === null ? 'null' : Array.isArray(v) ? `[${v.length}${v.length && d < 3 ? ' ' + shape(v[0], d + 1) : ''}]` : typeof v === 'object' ? (d > 3 ? '{..}' : '{' + Object.entries(v).slice(0, 14).map(([k, x]) => k + ':' + shape(x, d + 1)).join(',') + '}') : typeof v === 'string' ? 's' + v.length : typeof v === 'number' ? String(v) : typeof v;
for (const [k, l] of Object.entries(sets)) {
  const days = {}; for (const x of l) { const d = x.s.mtime.toISOString().slice(0, 10); days[d] ??= [0, 0]; days[d][0]++; days[d][1] += x.s.size; }
  console.log(k, l.length, Math.round(l.reduce((a, x) => a + x.s.size, 0) / 1e6) + 'MB', Object.entries(days).sort().slice(-14).map(([d, v]) => `${d.slice(5)}:${v[0]}/${Math.round(v[1] / 1e6)}MB`).join(' '));
}
const { readSession } = await import(pathToFileURL('H:\\MTechLabs\\Agent-Packs\\MTerm-CLI\\packs\\bench\\runs\\collect.mjs'));
for (const [k, l] of Object.entries(sets)) {
  const c = l.filter((x) => x.f.endsWith('.jsonl') || k === 'dsh').filter((x) => x.s.size > 2e4 && x.s.size < 3e6).sort((a, b) => b.s.mtime - a.s.mtime).slice(3, 5);
  const seen = {};
  for (const x of c) {
    const ev = k === 'dsh' ? readSession(x.f) : fs.readFileSync(x.f, 'utf8').split('\n').filter(Boolean).map((t) => { try { return JSON.parse(t); } catch { return {}; } });
    for (const e of ev) { const key = [e.type, e.payload?.type, e.message?.role].filter(Boolean).join('/'); if (!seen[key]) { seen[key] = 1; console.log(k, key, shape(e).slice(0, 700)); } }
  }
}
