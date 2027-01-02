// SPDX-License-Identifier: MIT
// Two real MCP stdio clients, no LLM API, no user data or network listener.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { readFleetSnapshot } from '../dist/fleet-telemetry.js';
const entry = path.resolve('bin/mterm-cli.js');
async function connect(dir, root, label, name, flags = []) {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [entry, 'mcp', '--stdio', '--root', root, '--fleet-dir', dir, '--client-label', label, ...flags],
    stderr: 'pipe',
  });
  const client = new Client({ name, version: '0.1.0' });
  await client.connect(transport);
  return { client, transport };
}
async function eventually(fn) {
  for (let i = 0; i < 40; i++) {
    const result = await fn();
    if (result) return result;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw Error('Expected telemetry checkpoint never became visible.');
}
test('two different MCP client names can use MTerm concurrently, and local activity is measured', async () => {
  const parent = await fs.mkdtemp(path.join(os.tmpdir(), 'mterm-mcp-fleet-real-'));
  const telemetry = path.join(parent, 'metrics');
  const root = path.join(parent, 'workspace');
  await fs.mkdir(root);
  await fs.writeFile(path.join(root, 'note.txt'), 'public test fixture');
  let a, b;
  try {
    a = await connect(telemetry, root, 'Satelligence Qwen', 'satelligence-local-qwen-client');
    b = await connect(telemetry, root, 'Claude MCP', 'claude-mcp-compatible-client');
    await a.client.ping();
    await b.client.ping();
    const names = (await a.client.listTools()).tools.map((x) => x.name);
    assert.ok(names.includes('mterm_read_file'));
    assert.ok(!names.includes('mterm_write_file'));
    const first = await a.client.callTool({ name: 'mterm_read_file', arguments: { path: 'note.txt' } });
    assert.equal(first.isError, false);
    const second = await b.client.callTool({ name: 'mterm_read_file', arguments: { path: 'note.txt' } });
    assert.equal(second.isError, false);
    const rejected = await b.client.callTool({
      name: 'mterm_read_file',
      arguments: { path: '../outside.txt' },
    });
    assert.equal(rejected.isError, true);
    const snapshot = await eventually(async () => {
      const x = await readFleetSnapshot(telemetry);
      return x.totalCalls === 3 ? x : null;
    });
    assert.equal(snapshot.activeInstances, 2);
    assert.equal(snapshot.activeRequests, 0);
    assert.equal(snapshot.failedCalls, 1);
    assert.equal(snapshot.categories.read, 3);
    assert.equal(snapshot.percentages.read, 100);
    assert.ok(snapshot.instances.some((x) => x.label === 'Satelligence Qwen' && x.totalCalls === 1));
    assert.ok(snapshot.instances.some((x) => x.label === 'Claude MCP' && x.totalCalls === 2));
    assert.equal(snapshot.clientIdentityVerified, false);
    assert.ok(snapshot.instances.some((x) => x.clientReportedName === 'satelligence-local-qwen-client'));
    assert.ok(snapshot.instances.some((x) => x.clientReportedName === 'claude-mcp-compatible-client'));
    assert.ok(snapshot.instances.every((x) => x.percentages.read === 100));
    assert.equal(snapshot.observedTokenUsage, null);
    const records = await fs.readdir(telemetry);
    for (const filename of records) {
      const file = await fs.readFile(path.join(telemetry, filename), 'utf8');
      assert.ok(!file.includes('note.txt'));
      assert.ok(!file.includes('public test fixture'));
      assert.ok(!file.includes('outside.txt'));
    }
  } finally {
    if (a) {
      await a.client.close().catch(() => {});
      await a.transport.close().catch(() => {});
    }
    if (b) {
      await b.client.close().catch(() => {});
      await b.transport.close().catch(() => {});
    }
    await fs.rm(parent, { recursive: true, force: true });
  }
});

test('an actually launched owned process is counted as running then stops', async () => {
  const parent = await fs.mkdtemp(path.join(os.tmpdir(), 'mterm-mcp-owned-fleet-'));
  const telemetry = path.join(parent, 'metrics');
  const root = path.join(parent, 'workspace');
  await fs.mkdir(root);
  let opened;
  try {
    opened = await connect(telemetry, root, 'Local job owner', 'mterm-owned-job-test', ['--allow-exec']);
    const started = await opened.client.callTool({
      name: 'mterm_start_process',
      arguments: { command: process.execPath, args: ['-e', 'setInterval(()=>{},1000)'] },
    });
    assert.equal(started.isError, false);
    const response =
      started.structuredContent ?? JSON.parse(started.content.find((x) => x.type === 'text').text);
    assert.ok(response.sessionId);
    const active = await eventually(async () => {
      const x = await readFleetSnapshot(telemetry);
      return x.activeOwnedJobs === 1 ? x : null;
    });
    assert.equal(active.activeInstances, 1);
    const stopped = await opened.client.callTool({
      name: 'mterm_stop_process',
      arguments: { sessionId: response.sessionId },
    });
    assert.equal(stopped.isError, false);
    const idle = await eventually(async () => {
      const x = await readFleetSnapshot(telemetry);
      return x.activeOwnedJobs === 0 ? x : null;
    });
    assert.equal(idle.activeOwnedJobs, 0);
    assert.ok(idle.categories.process >= 2);
  } finally {
    if (opened) {
      await opened.client.close().catch(() => {});
      await opened.transport.close().catch(() => {});
    }
    await fs.rm(parent, { recursive: true, force: true });
  }
});
