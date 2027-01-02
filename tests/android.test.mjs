// SPDX-License-Identifier: MIT
// AI-Change: 2026-12-12-android-control
import test from 'node:test';
import assert from 'node:assert/strict';
import { createAndroid } from '../dist/android.js';
import { deflateSync, crc32 } from 'node:zlib';
import path from 'node:path';
const profile = {
  label: 'Test Android',
  adb: path.resolve('adb.exe'),
  serial: 'emulator-5554',
  package: 'org.example.fixture',
  width: 10,
  height: 10,
  control: true,
  steps: 2,
  preview: true,
  screens: [
    {
      id: 'home',
      anchors: [
        [0, 0, 'ff0000'],
        [9, 9, 'ff0000'],
      ],
    },
    {
      id: 'rank',
      anchors: [
        [0, 0, '00ff00'],
        [9, 9, '00ff00'],
      ],
    },
  ],
  actions: [{ id: 'scores', from: 'home', to: 'rank', tap: [5, 6] }],
};
function png(red) {
  function chunk(k, v) {
    const name = Buffer.from(k),
      h = Buffer.alloc(4),
      c = Buffer.alloc(4);
    h.writeUInt32BE(v.length);
    c.writeUInt32BE(crc32(Buffer.concat([name, v])));
    return Buffer.concat([h, name, v, c]);
  }
  const hdr = Buffer.alloc(13);
  hdr.writeUInt32BE(10);
  hdr.writeUInt32BE(10, 4);
  hdr[8] = 8;
  hdr[9] = 2;
  const raw = Buffer.alloc(310);
  for (let i = 0; i < 10; i++) for (let j = 0; j < 10; j++) raw[i * 31 + 1 + j * 3 + (red ? 0 : 1)] = 255;
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', hdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
function fixture() {
  const state = { focus: profile.package, home: true, inputs: [], online: true };
  const agent = createAndroid(profile, async (args) => {
    assert.deepEqual(args.slice(0, 2), ['-s', profile.serial]);
    const cmd = args.slice(2).join(' ');
    if (cmd === 'get-state') return Buffer.from(state.online ? 'device' : 'offline');
    if (cmd === 'shell dumpsys window')
      return Buffer.from('  mCurrentFocus=Window{abc u0 ' + state.focus + '/.Main}');
    if (cmd === 'exec-out screencap -p') return png(state.home);
    if (cmd === 'shell input tap 5 6') {
      state.inputs.push(cmd);
      state.home = false;
      return Buffer.alloc(0);
    }
    throw Error('Unexpected input');
  });
  const mode = (m) => agent.change(m, agent.status().revision);
  const observe = () => agent.call('mterm_android_observe', {});
  const act = (id) => agent.call('mterm_android_act', { action: 'scores', observationId: id });
  return { agent, state, mode, observe, act };
}
test('owner grants, single use observations and verified transition', async () => {
  const { agent, state, mode, observe, act } = fixture();
  const old = agent.status().revision;
  assert.ok((await observe()).isError);
  mode('observe');
  assert.throws(() => agent.change('control', old));
  const r = await observe();
  assert.equal(r.structuredContent.screen, 'home');
  assert.equal(r.content[1].type, 'image');
  assert.ok((await act(r.structuredContent.observationId)).isError);
  mode('control');
  const id = (await observe()).structuredContent.observationId;
  const res = await act(id);
  assert.equal(res.structuredContent.screen, 'rank');
  assert.equal(res.structuredContent.verified, true);
  assert.ok((await act(id)).isError);
  assert.equal(state.inputs.length, 1);
  assert.equal(agent.status().remaining, 1);
  mode('off');
  assert.ok((await observe()).isError);
});
test('reject foreground, state drift, offline, injected args and duplicate operations', async () => {
  for (const change of [{ focus: 'org.example.other' }, { online: false }, { home: false }]) {
    const { state, mode, observe, act, agent } = fixture();
    mode('control');
    const id = (await observe()).structuredContent.observationId;
    assert.ok((await agent.call('mterm_android_observe', { serial: 'other' })).isError);
    Object.assign(state, change);
    assert.ok((await act(id)).isError);
    assert.equal(state.inputs.length, 0);
    assert.equal(agent.status().mode, 'off');
  }
});
test('source profile rejects arbitrary commands, malformed coordinates and duplicate states', () => {
  for (const p of [
    { command: 'anything' },
    { serial: '-x' },
    { actions: [{ ...profile.actions[0], tap: [10, 5] }] },
    { screens: [...profile.screens, profile.screens[0]] },
  ])
    assert.throws(() => createAndroid({ ...profile, ...p }, async () => Buffer.alloc(0)));
});

import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import os from 'node:os';
import fs from 'node:fs/promises';
import { parseHost } from '../dist/cli.js';
test('Android-only stdio uses the official SDK and never implicitly grants control or unrelated tools', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'mterm-android-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const config = path.join(root, 'profile.json');
  await fs.writeFile(config, JSON.stringify({ ...profile, adb: path.join(root, 'adb.exe') }));
  const flags = ['--stdio', '--root', root, '--android-profile', config];
  for (const extra of [['--allow-exec'], ['--allow-write'], ['--android-profile', config]])
    assert.throws(() => parseHost([...flags, ...extra]));
  assert.throws(() => parseHost(['--stdio', '--root', root, '--allow-android-control']));
  for (const control of [false, true]) {
    const client = new Client({ name: 'android-integration', version: '1.0.0' });
    try {
      await client.connect(
        new StdioClientTransport({
          command: process.execPath,
          args: [
            path.resolve('bin/mterm-cli.js'),
            'mcp',
            ...flags,
            ...(control ? ['--allow-android-control'] : []),
          ],
          stderr: 'pipe',
        }),
      );
      const { tools } = await client.listTools();
      assert.deepEqual(
        tools.map((t) => t.name),
        ['mterm_android_status', 'mterm_android_observe', ...(control ? ['mterm_android_act'] : [])],
      );
      const status = await client.callTool({ name: 'mterm_android_status', arguments: {} });
      assert.equal(status.structuredContent.mode, control ? 'control' : 'observe');
      assert.equal(JSON.stringify(status).includes('emulator-5554'), false);
      const result = await client.callTool({ name: 'mterm_android_observe', arguments: {} });
      assert.equal(result.isError, true);
      assert.equal(JSON.stringify(result).includes(root), false);
    } finally {
      await client.close();
    }
  }
});
test('stop during capture prevents dispatch, concurrent work is denied, revision cannot restart a stopped session', async () => {
  let unblock, started;
  const pending = new Promise((r) => {
      unblock = r;
    }),
    ready = new Promise((r) => {
      started = r;
    });
  const agent = createAndroid(profile, async () => {
    started();
    await pending;
    return Buffer.from('device');
  });
  const previous = agent.change('control', agent.status().revision);
  const request = agent.call('mterm_android_observe', {});
  await ready;
  assert.equal((await agent.call('mterm_android_observe', {})).structuredContent.error, 'ANDROID_BUSY');
  agent.stop();
  unblock();
  assert.ok((await request).isError);
  assert.equal(agent.status().mode, 'off');
  assert.throws(() => agent.change('control', previous.revision));
});
test('expiry disables the grant and independent sessions reject another observation', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1000 });
  const a = fixture(),
    b = fixture();
  a.mode('control');
  b.mode('control');
  const id = (await a.observe()).structuredContent.observationId;
  assert.ok((await b.act(id)).isError);
  t.mock.timers.tick(301000);
  assert.equal(a.agent.status().mode, 'off');
  assert.ok((await a.act(id)).isError);
  assert.equal(a.state.inputs.length + b.state.inputs.length, 0);
});

test('local calibration reports only requested pixel anchors for the foreground package', async () => {
  const { androidInspect } = await import('../dist/android.js');
  const calls = [];
  const run = async (args) => {
    const cmd = args.slice(2).join(' ');
    calls.push(cmd);
    if (cmd === 'get-state') return Buffer.from('device');
    if (cmd === 'shell dumpsys window')
      return Buffer.from('mCurrentFocus=Window{1 u0 org.example.fixture/.Main}');
    if (cmd === 'exec-out screencap -p') return png(true);
    throw Error('unexpected command');
  };
  const base = [profile.adb, profile.serial, profile.package];
  const result = await androidInspect([...base, '1,3', '8,8'], run);
  assert.deepEqual(result, {
    width: 10,
    height: 10,
    anchors: [
      [1, 3, 'ff0000'],
      [8, 8, 'ff0000'],
    ],
  });
  assert.equal(calls.filter((x) => x === 'shell dumpsys window').length, 2);
  await assert.rejects(androidInspect([...base, '0,abc'], run));
  await assert.rejects(androidInspect([...base.slice(0, 2), 'org.wrong.package'], run));
  assert.equal(calls.filter((x) => x === 'exec-out screencap -p').length, 1);
});

test('an Android host takes none of the options that widen what a client can do', async () => {
  const { parseHost } = await import('../dist/cli.js');
  const base = ['--stdio', '--root', process.cwd(), '--android-profile', path.resolve('profile.json')];
  assert.doesNotThrow(() => parseHost(base));
  for (const extra of [
    ['--allow-write'],
    ['--allow-exec'],
    ['--allow-browser'],
    ['--fleet-dir', path.resolve('fleet')],
  ])
    assert.throws(() => parseHost([...base, ...extra]), /dedicated Android host/, extra[0]);
});
