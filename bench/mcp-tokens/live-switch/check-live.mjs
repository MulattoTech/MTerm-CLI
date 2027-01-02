// After the switch: a local client of the live copy lists its tools and runs one command.
import { spawn } from 'node:child_process'; import readline from 'node:readline';
const c = spawn(process.execPath, ['H:\\MTechLabs\\MCP\\runtime\\gateway.mjs', '--config', 'H:\\MTechLabs\\MCP\\state\\manager.json', '--client', 'switch-check'], { stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true });
const send = (m) => c.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n'); setTimeout(() => { console.log('TIMEOUT'); c.stdin.end(); setTimeout(() => process.exit(1), 2000); }, 30000).unref();
send({ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'switch-check', version: '1' } } });
readline.createInterface({ input: c.stdout }).on('line', (l) => { const j = JSON.parse(l);
  if (j.id === 1) { console.log('server', JSON.stringify(j.result.serverInfo)); send({ method: 'notifications/initialized' }); send({ id: 2, method: 'tools/list' }); }
  if (j.id === 2) { const t = j.result.tools; console.log('tools', t.length, 'text chars', t.reduce((n, x) => n + (x.description ?? '').length, 0), '| read_file:', t.find((x) => x.name === 'read_file').description.slice(0, 120)); send({ id: 3, method: 'tools/call', params: { name: 'start_process', arguments: { command: 'echo hello-live', timeout_ms: 8000 } } }); }
  if (j.id === 3) { console.log('command', JSON.stringify(j.result).slice(0, 200)); c.stdin.end(); } });
