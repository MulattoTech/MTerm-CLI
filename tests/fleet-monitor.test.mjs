// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import { FleetTelemetry, readFleetSnapshot, classifyTool } from '../dist/fleet-telemetry.js';
import { startFleetDashboard } from '../dist/fleet-dashboard.js';

async function temp(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'mterm-fleet-'));
  return root;
}
test('tool categories are deterministic and model labels are not inferred', () => {
  assert.equal(classifyTool('mterm_read_file'), 'read');
  assert.equal(classifyTool('mterm_write_file'), 'write');
  assert.equal(classifyTool('mterm_start_process'), 'process');
  assert.equal(classifyTool('mterm_git_diff'), 'git');
  assert.equal(classifyTool('mterm_config_get'), 'configuration');
  assert.equal(classifyTool('mterm_pack_foo'), 'extensions');
  assert.equal(classifyTool('some_unclassified_tool'), 'other');
});
test('independent MCP instances have separate IDs, measured requests and categories', async (t) => {
  const dir = await temp(t);
  const a = await FleetTelemetry.open(dir, 'Satelligence Qwen');
  const b = await FleetTelemetry.open(dir, 'Claude MCP');
  t.after(async () => {
    await a.close();
    await b.close();
    await fs.rm(dir, { recursive: true, force: true });
  });
  a.setOwnedJobs(() => 2);
  const stop = a.begin('mterm_read_file');
  await a.flush();
  await b.record('mterm_start_process', 'ok', 13);
  let snap = await readFleetSnapshot(dir);
  assert.equal(snap.activeInstances, 2);
  assert.equal(snap.activeRequests, 1);
  assert.equal(snap.activeOwnedJobs, 2);
  assert.equal(snap.totalCalls, 1);
  assert.equal(snap.instances.length, 2);
  assert.ok(snap.instances.some((x) => x.label === 'Satelligence Qwen' && x.activeRequests === 1));
  await stop('ok', 7);
  snap = await readFleetSnapshot(dir);
  assert.equal(snap.totalCalls, 2);
  assert.equal(snap.activeRequests, 0);
  assert.equal(snap.activeOwnedJobs, 2);
  assert.equal(snap.categories.read, 1);
  assert.equal(snap.categories.process, 1);
  assert.equal(snap.percentages.read, 50);
  assert.equal(snap.percentages.process, 50);
  assert.equal(snap.observedTokenUsage, null);
});
test('errors count without argument, outputs, or credential contents', async (t) => {
  const dir = await temp(t);
  const a = await FleetTelemetry.open(dir, 'test-agent');
  t.after(async () => {
    await a.close();
    await fs.rm(dir, { recursive: true, force: true });
  });
  await a.record('mterm_write_file', 'OUTSIDE_ROOT', 2);
  const snap = await readFleetSnapshot(dir);
  assert.equal(snap.failedCalls, 1);
  assert.equal(snap.totalCalls, 1);
  const files = await fs.readdir(dir);
  assert.equal(files.length, 1);
  const bytes = await fs.readFile(path.join(dir, files[0]), 'utf8');
  assert.ok(!bytes.includes('secretArgument='));
  assert.ok(bytes.includes('OUTSIDE_ROOT'));
  assert.ok(!bytes.includes('tokenUsage'));
});
test('closed and stale hosts are not marked active', async (t) => {
  const dir = await temp(t);
  const a = await FleetTelemetry.open(dir, 'one');
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const id = a.id;
  await a.record('mterm_read_file', 'ok', 1);
  await a.close();
  let snap = await readFleetSnapshot(dir);
  assert.equal(snap.activeInstances, 0);
  assert.equal(snap.activeOwnedJobs, 0);
  assert.equal(snap.instances[0].status, 'stopped');
  const file = path.join(dir, 'mterm-instance-' + id + '.json');
  const j = JSON.parse(await fs.readFile(file, 'utf8'));
  j.stoppedAt = null;
  j.heartbeatAt = new Date(Date.now() - 90000).toISOString();
  await fs.writeFile(file, JSON.stringify(j));
  snap = await readFleetSnapshot(dir);
  assert.equal(snap.activeInstances, 0);
  assert.equal(snap.instances[0].status, 'stale');
});
test('symlinked telemetry files are ignored', async (t) => {
  const dir = await temp(t);
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const outside = path.join(dir, 'outside.txt');
  await fs.writeFile(outside, 'not telemetry');
  try {
    await fs.symlink(outside, path.join(dir, 'mterm-instance-00000000-0000-4000-8000-000000000000.json'));
  } catch (e) {
    if (e.code === 'EPERM' || e.code === 'EACCES') return t.skip('symlinks unavailable');
    throw e;
  }
  const snap = await readFleetSnapshot(dir);
  assert.equal(snap.totalCalls, 0);
  assert.equal(snap.instances.length, 0);
});
async function get(port, url) {
  return new Promise((resolve, reject) => {
    const req = http.get({ hostname: '127.0.0.1', port, path: url, timeout: 3000 }, (res) => {
      let data = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        data += chunk;
      });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: data }));
    });
    req.on('error', reject);
  });
}
test('dashboard is loopback-only, read-only and provides live counts', async (t) => {
  const dir = await temp(t);
  const m = await FleetTelemetry.open(dir, 'MTerm Qwen');
  t.after(async () => {
    await m.close();
  });
  await m.record('mterm_read_file', 'ok', 3);
  const app = await startFleetDashboard(dir, 0);
  t.after(
    () =>
      new Promise((resolve) => {
        app.server.close(resolve);
        app.server.closeAllConnections();
      }),
  );
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const address = app.server.address();
  assert.equal(address.address, '127.0.0.1');
  const report = await get(address.port, '/api/fleet');
  assert.equal(report.status, 200);
  assert.equal(report.headers['access-control-allow-origin'], undefined);
  assert.equal(report.headers['cache-control'], 'no-store');
  const body = JSON.parse(report.body);
  assert.equal(body.activeInstances, 1);
  assert.equal(body.totalCalls, 1);
  assert.equal(body.instances[0].label, 'MTerm Qwen');
  assert.equal((await get(address.port, '/')).status, 200);
  assert.equal((await get(address.port, '/missing')).status, 404);
});
test('host header and cross-origin access are rejected at the local dashboard', async (t) => {
  const dir = await temp(t);
  const app = await startFleetDashboard(dir, 0);
  t.after(
    () =>
      new Promise((resolve) => {
        app.server.close(resolve);
        app.server.closeAllConnections();
      }),
  );
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const port = app.server.address().port;
  const attempt = (headers) =>
    new Promise((resolve, reject) => {
      const request = http.get({ hostname: '127.0.0.1', port, path: '/api/fleet', headers }, (r) => {
        r.resume();
        r.on('end', () => resolve(r.statusCode));
      });
      request.on('error', reject);
    });
  assert.equal(await attempt({ Host: 'evil.example' }), 403);
  assert.equal(await attempt({ Host: '127.0.0.1:' + port, Origin: 'https://evil.example' }), 403);
  assert.equal(await attempt({ Host: '127.0.0.1:' + port }), 200);
});
test('HTML uses a strict CSP and does not render unsanitized model labels', async (t) => {
  const dir = await temp(t);
  await assert.rejects(FleetTelemetry.open(dir, '<img src=x onerror=1>'));
  const m = await FleetTelemetry.open(dir, 'Safe MCP');
  t.after(async () => {
    await m.close();
  });
  await m.record('mterm_read_file', 'ok', 1);
  const app = await startFleetDashboard(dir, 0);
  t.after(
    () =>
      new Promise((resolve) => {
        app.server.close(resolve);
        app.server.closeAllConnections();
      }),
  );
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const page = await get(app.server.address().port, '/');
  assert.equal(page.status, 200);
  assert.ok(page.headers['content-security-policy'].includes("default-src 'none'"));
  assert.ok(page.body.includes('Observed tool calls'));
  assert.ok(page.body.includes('Not measured'));
  assert.ok(!page.body.includes('<img src=x onerror=1>'));
});
