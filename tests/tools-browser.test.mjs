// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { BrowserController, browserSchemas } from '../dist/tools/browser.js';
import { RootPolicy } from '../dist/policy.js';
import { parseHost } from '../dist/cli.js';

const cli = path.resolve('bin/mterm-cli.js');
async function toolNames(extra) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'mterm-browser-'));
  const client = new Client({ name: 'test', version: '1' });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [cli, 'mcp', '--stdio', '--root', root, ...extra],
    }),
  );
  try {
    return (await client.listTools()).tools.map((tool) => tool.name);
  } finally {
    await client.close();
  }
}

test('browser tools appear only with --allow-browser', async () => {
  const off = await toolNames([]);
  assert.equal(off.filter((name) => name.startsWith('mterm_browser_')).length, 0);
  const on = await toolNames(['--allow-browser']);
  assert.equal(on.filter((name) => name.startsWith('mterm_browser_')).length, 7);
  assert.deepEqual(
    on.filter((name) => !name.startsWith('mterm_browser_')),
    off,
  );
});

test('packs-only refuses browser control', () => {
  assert.throws(() =>
    parseHost([
      '--stdio',
      '--root',
      '.',
      '--packs-only',
      '--allow-exec',
      '--allow-browser',
      '--pack-registry',
      path.resolve('r.json'),
      '--allow-pack',
      'code',
    ]),
  );
});

test('only web addresses are accepted and saving needs write access', async () => {
  for (const url of ['file:///etc/passwd', 'javascript:1', 'data:text/html,x'])
    assert.equal(browserSchemas.navigate.safeParse({ url }).success, false);
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'mterm-browser-'));
  const controller = new BrowserController(await RootPolicy.create([root]), false, async () => {
    throw new Error('must not launch');
  });
  await assert.rejects(controller.screenshot({ outPath: 'a.png' }), { code: 'WRITE_DISABLED' });
});

// Runs where a Chromium, Edge or Chrome and the playwright package are present.
test('drives a real page, keeps files inside the root and times out', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'mterm-browser-'));
  const controller = new BrowserController(await RootPolicy.create([root]), true);
  const server = http.createServer((_, res) => {
    res.setHeader('content-type', 'text/html');
    res.end('<title>Fixture</title><button aria-label="Submit Action">Go</button><input id="q">');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await controller.close();
    server.close();
  });
  const url = 'http://127.0.0.1:' + server.address().port + '/';
  let opened;
  try {
    opened = await controller.navigate({ url });
  } catch (error) {
    if (error.code === 'BROWSER_UNAVAILABLE') return t.skip('no browser on this machine');
    throw error;
  }
  assert.equal(opened.title, 'Fixture');
  await controller.type({ selector: '#q', text: 'hello' });
  await controller.click({ selector: 'button' });
  assert.equal((await controller.evaluate({ script: 'document.querySelector("#q").value' })).value, 'hello');
  assert.match(JSON.stringify(await controller.snapshot({})), /Submit Action/);
  assert.deepEqual(await controller.screenshot({ outPath: 'shot.png' }), { saved: true, path: 'shot.png' });
  await assert.rejects(controller.screenshot({ outPath: 'shot.png' }), { code: 'WRITE_FAILED' });
  await assert.rejects(controller.screenshot({ outPath: '../out.png' }));
  await assert.rejects(controller.evaluate({ script: 'new Promise(() => {})', timeoutMs: 300 }), {
    code: 'BROWSER_TIMEOUT',
  });
});

test('the time limit covers starting the browser, and actions take turns', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'mterm-browser-'));
  let started = 0;
  const slow = new BrowserController(await RootPolicy.create([root]), false, () => {
    started++;
    return new Promise(() => {});
  });
  const stop = new AbortController();
  const first = slow.click({ selector: 'a' }, stop.signal);
  const second = slow.click({ selector: 'a' }, AbortSignal.abort());
  setTimeout(() => stop.abort(), 50);
  await assert.rejects(first, { code: 'CANCELLED' });
  await assert.rejects(second, { code: 'CANCELLED' });
  assert.equal(started, 1, 'the second never started a browser of its own');
});

test('a slow browser start does not use up the action limit', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'mterm-browser-'));
  const page = { isClosed: () => false, evaluate: async () => 7, url: () => 'about:blank' };
  const browser = {
    isConnected: () => true,
    contexts: () => [{ newPage: async () => page }],
    close: async () => {},
  };
  const launch = () => new Promise((resolve) => setTimeout(() => resolve(browser), 400));
  const controller = new BrowserController(await RootPolicy.create([root]), false, async () => ({ launch }));
  assert.equal((await controller.evaluate({ script: '7', timeoutMs: 100 })).value, 7);
  await controller.close();
});
