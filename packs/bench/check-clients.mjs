// SPDX-License-Identifier: MIT
// Starts the MCP server of every built client file and lists its tools. No model. Usage: node packs/bench/check-clients.mjs DIST
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const clients = path.join(path.resolve(process.argv[2]), 'clients');
const check = (job) =>
  new Promise((resolve) => {
    const { command, args } = JSON.parse(fs.readFileSync(path.join(clients, `${job}.mcp.json`), 'utf8'))
      .mcpServers.mterm;
    const started = performance.now();
    const child = spawn(command, args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    const send = (m) => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n');
    let out = '';
    let err = '';
    child.stderr.on('data', (d) => (err += d));
    child.stdout.on('data', (d) => {
      out += d;
      for (let i; (i = out.indexOf('\n')) >= 0; out = out.slice(i + 1)) {
        const m = JSON.parse(out.slice(0, i));
        if (m.id === 1) {
          send({ method: 'notifications/initialized' });
          send({ id: 2, method: 'tools/list', params: {} });
        }
        if (m.id === 2) {
          const ms = Math.round(performance.now() - started);
          child.kill();
          const size = JSON.stringify(m.result.tools).length;
          resolve(
            `${job}: ${m.result.tools.map((t) => t.name.replace('mterm_pack_', '')).join(', ')} | ${size} chars, ${ms} ms${err ? ' | ' + err.trim() : ''}`,
          );
        }
      }
    });
    child.on('close', (code) => resolve(`${job}: FAILED, exit ${code} ${err.trim()}`));
    send({
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: { name: 'check', version: '0' },
      },
    });
  });
const jobs = fs
  .readdirSync(clients)
  .filter((f) => f.endsWith('.mcp.json'))
  .map((f) => f.slice(0, -9));
console.log((await Promise.all(jobs.map(check))).join('\n'));
