// SPDX-License-Identifier: MIT
// Writes the file that --upstream reads: how to start a larger MCP server, and the tools it has today.
// The server is started once here to list them, so that no agent has to. Writes only OUT.
// Usage: node packs/upstream.mjs --name NAME --out ABS_FILE [--omit TOOL,TOOL] -- ABS_COMMAND [ARGS...]
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const split = process.argv.indexOf('--');
const own = process.argv.slice(2, split);
const option = (name) => (own.includes(name) ? own[own.indexOf(name) + 1] : undefined);
const [command, ...args] = split < 0 ? [] : process.argv.slice(split + 1);
const [name, out] = [option('--name'), option('--out')];
if (!name || !out || !path.isAbsolute(out) || !command || !path.isAbsolute(command))
  throw new Error(
    'Use: node packs/upstream.mjs --name NAME --out ABS_FILE [--omit TOOL,TOOL] -- ABS_COMMAND [ARGS...]',
  );
const omit = new Set(option('--omit')?.split(','));

const child = spawn(command, args, { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
const send = (m) => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n');
const waiting = new Map();
const ask = (id, method, params) =>
  new Promise((resolve, reject) => {
    waiting.set(id, (m) => (m.error ? reject(new Error(m.error.message)) : resolve(m.result)));
    send({ id, method, params });
  });
let buffer = '';
child.stdout.setEncoding('utf8').on('data', (d) => {
  buffer += d;
  for (let i; (i = buffer.indexOf('\n')) >= 0; buffer = buffer.slice(i + 1)) {
    const line = buffer.slice(0, i).trim();
    if (line) {
      const m = JSON.parse(line);
      if (m.method === undefined) waiting.get(m.id)?.(m);
    }
  }
});
const timer = setTimeout(() => {
  child.kill();
  throw new Error('The server did not answer within 60 seconds.');
}, 60000);
await ask(1, 'initialize', {
  protocolVersion: '2025-06-18',
  capabilities: {},
  clientInfo: { name: 'mterm-upstream', version: '0' },
});
send({ method: 'notifications/initialized' });
const tools = [];
let cursor;
do {
  const page = await ask(2 + tools.length, 'tools/list', cursor ? { cursor } : {});
  tools.push(...page.tools);
  cursor = page.nextCursor;
} while (cursor);
clearTimeout(timer);
child.stdin.end();
setTimeout(() => child.kill(), 3000).unref();
const kept = tools
  .filter((t) => !omit.has(t.name))
  .map(({ name, description, inputSchema }) => ({ name, description, inputSchema }));
fs.writeFileSync(out, JSON.stringify({ schemaVersion: 1, name, command, args, tools: kept }, null, 1) + '\n');
console.log(`${kept.length} of ${tools.length} tools written to ${out}`);
