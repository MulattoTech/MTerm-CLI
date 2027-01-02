// Free check for the other agents: starts an entry the way Orca hands it out, lists the tools, checks names and schemas, then stops it.
// node24.exe compat.mjs COMMAND ARGS...
import { spawn } from 'node:child_process';
const [, , cmd, ...args] = process.argv;
const t0 = Date.now();
const c = spawn(cmd, args, { cwd: 'C:/', windowsHide: true });
let o = '', id = 0; const wait = {}; let err = '';
c.stderr.on('data', (d) => { err += d; });
c.stdout.on('data', (d) => { o += d; for (let i; (i = o.indexOf('\n')) >= 0; o = o.slice(i + 1)) { try { const m = JSON.parse(o.slice(0, i)); wait[m.id]?.(m); } catch { console.log('NOT JSON ON STDOUT', o.slice(0, 200)); } } });
const send = (m) => c.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n');
const ask = (method, params) => new Promise((r) => { wait[++id] = r; send({ id, method, params }); });
setTimeout(() => { console.log('TIMEOUT', err.slice(0, 400)); c.kill(); process.exit(1); }, 20000).unref();
const init = await ask('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'compat', version: '0' } });
send({ method: 'notifications/initialized' });
console.log('server', JSON.stringify(init.result?.serverInfo ?? init.error), 'capabilities', JSON.stringify(init.result?.capabilities), Date.now() - t0, 'ms');
const tools = (await ask('tools/list', {})).result.tools;
// The strictest rule of the common model providers: letters, digits, _ and -, at most 64 characters, no combining keywords.
const plain = new Set(['type', 'properties', 'required', 'description', 'enum', 'items', 'minimum', 'maximum', 'minLength', 'maxLength', 'minItems', 'maxItems', 'pattern', 'default', 'title', 'format']);
for (const t of tools) {
  const longest = `mcp_mterm-orca-d64dec_${t.name}`;
  const odd = new Set();
  (function walk(s, isMap) { if (s && typeof s === 'object') for (const [k, v] of Object.entries(s)) { if (!isMap && !Array.isArray(s) && !plain.has(k)) odd.add(k); if (k !== 'enum' && k !== 'required') walk(v, !isMap && k === 'properties'); } })(t.inputSchema, false);
  console.log(t.name, '| with the longest prefix', longest.length, '| name ok', /^[a-zA-Z][\w-]{0,63}$/.test(longest), '| schema words beyond the basics:', [...odd].join(', ') || 'none', '| output schema', !!t.outputSchema);
  console.log('  ', JSON.stringify(t.inputSchema));
}
const r = await ask('tools/call', { name: tools.find((t) => /orca/.test(t.name)).name, arguments: { q: 'start-worker' } });
console.log('call:', (r.result?.content?.[0]?.text ?? JSON.stringify(r)).slice(0, 120).replace(/\n/g, ' / '));
c.stdin.end();
const gone = await new Promise((res) => { c.on('exit', () => res(true)); setTimeout(() => res(false), 5000); });
console.log('stops by itself when its agent goes:', gone, err ? `stderr: ${err.slice(0, 300)}` : '');
if (!gone) c.kill();
process.exit(0);
