// Starts the server exactly as orca-paste.json says, lists its tools and calls each one. No model, no cost.
// node24.exe check.mjs [folder to start in]
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
const s = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'orca-paste.json'), 'utf8')).mcpServers.mterm;
// Only what an agent app passes on anyway, plus the entry's own env.
const pass = ['PATH', 'SYSTEMROOT', 'TEMP', 'TMP', 'PATHEXT', 'COMSPEC'];
const base = Object.fromEntries(Object.entries(process.env).filter(([k]) => pass.includes(k.toUpperCase())));
const t0 = Date.now();
const c = spawn(s.command, s.args, { cwd: process.argv[2] ?? process.cwd(), env: { ...base, ...s.env }, windowsHide: true });
let o = '', id = 0;
const wait = {};
c.stderr.on('data', (d) => console.log('ERR', String(d).slice(0, 300)));
c.stdout.on('data', (d) => {
  o += d;
  for (let i; (i = o.indexOf('\n')) >= 0; o = o.slice(i + 1)) { const m = JSON.parse(o.slice(0, i)); wait[m.id]?.(m); }
});
const send = (m) => c.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n');
const ask = (method, params) => new Promise((r) => { wait[++id] = r; send({ id, method, params }); });
await ask('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'check', version: '0' } });
send({ method: 'notifications/initialized' });
const tools = (await ask('tools/list', {})).result.tools;
console.log(tools.map((t) => t.name).join(', '), '|', JSON.stringify(tools).length, 'characters |', Date.now() - t0, 'ms');
const calls = [
  ['mterm_pack_orca__help', { q: 'start-worker' }],
  ['mterm_pack_test-logs__failures', { repo: 'MulattoTech/MTerm-CLI', pr: 301 }],
  ['mterm_pack_pr-review__bundle', { repo: 'MulattoTech/MTerm-CLI', pr: 300, max: 1500 }],
];
for (const line of await Promise.all(calls.map(async ([name, args]) => {
  const a = Date.now();
  const m = await ask('tools/call', { name, arguments: args });
  return `## ${name} ${Date.now() - a} ms ${m.result?.isError || m.error ? 'ERROR' : 'ok'}\n${(m.result?.content?.[0]?.text ?? JSON.stringify(m)).slice(0, 420)}`;
}))) console.log(line);
c.kill();
