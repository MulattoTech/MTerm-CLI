// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createComputer, computerContent, planActions } from '../dist/shared/computer.mjs';
import { parseHost } from '../dist/cli.js';

const windows = [
  { id: 1, title: 'My Game', process: 'game' },
  { id: 2, title: 'Bank - Browser', process: 'chrome' },
  { id: 3, title: 'My Game vault', process: 'KeePass' },
];
function fake(allow, calls = [], answer) {
  const host = () => ({
    child: { exitCode: null, kill() {} },
    ask: async (q) => {
      calls.push(q);
      if (q.op === 'list') return { ok: true, result: { windows } };
      return (
        answer ?? { ok: true, result: { image: 'AAAA', width: 10, height: 10, client: { w: 40, h: 40 } } }
      );
    },
  });
  return createComputer({ windows: allow, host, platform: 'win32' });
}

test('only named windows can be seen or touched, and password managers never', async () => {
  assert.deepEqual(
    (await fake(['my game']).look()).windows.map((w) => w.id),
    [1],
  );
  assert.deepEqual(
    (await fake(['*']).look()).windows.map((w) => w.id),
    [1, 2],
  );
  await assert.rejects(fake(['my game']).look({ window: 'Bank' }), { code: 'NO_WINDOW' });
  await assert.rejects(fake(['*']).act({ window: 'vault', actions: [{ type: 'wait', ms: 10 }] }), {
    code: 'NO_WINDOW',
  });
  assert.throws(() => createComputer({ windows: [] }), { code: 'INVALID_ARGUMENT' });
});

test('actions are checked and bounded before anything runs', async () => {
  const calls = [];
  const computer = fake(['my game'], calls);
  for (const actions of [
    [],
    [{ type: 'run' }],
    [{ type: 'key', key: 'win+r' }],
    [{ type: 'key', key: 'alt+tab' }],
    [{ type: 'key', key: 'alt+f4' }],
    [{ type: 'key', key: 'ctrl+shift+esc' }],
    [
      { type: 'down', key: 'alt' },
      { type: 'key', key: 'tab' },
    ],
    [{ type: 'click', x: -1, y: 1 }],
    [
      { type: 'wait', ms: 10000 },
      { type: 'wait', ms: 10000 },
      { type: 'wait', ms: 10 },
    ],
  ])
    await assert.rejects(computer.act({ window: 'My Game', actions }), { code: 'INVALID_ARGUMENT' });
  assert.equal(calls.length, 0);
  assert.deepEqual(planActions([{ type: 'key', key: 'ctrl+s' }])[0].keys, [17, 83]);
  const result = await computer.act({ window: 'My Game', actions: [{ type: 'click', x: 1, y: 2 }] });
  assert.equal(calls.at(-1).op, 'act');
  assert.deepEqual(
    computerContent(result).content.map((c) => c.type),
    ['text', 'image'],
  );
});

test('a stopped run reports why', async () => {
  const answer = { ok: false, error: 'STOPPED: the mouse is in the top-left corner' };
  await assert.rejects(fake(['*'], [], answer).look({ window: 'My Game' }), { code: 'STOPPED' });
});

test('the CLI flag needs named windows', () => {
  const base = ['--stdio', '--root', '.'];
  assert.throws(() => parseHost([...base, '--allow-computer']));
  assert.throws(() => parseHost([...base, '--computer-window', 'x']));
  assert.deepEqual(parseHost([...base, '--allow-computer', '--computer-window', 'Game']).computerWindows, [
    'Game',
  ]);
  assert.throws(() => parseHost([...base, '--memory-dir', 'relative']));
  assert.ok(parseHost([...base, '--memory-dir', path.resolve('m')]).memoryDir);
});

test('a picture of another size is reported to the helper, which refuses', async () => {
  const calls = [];
  const computer = fake(['*'], calls);
  await computer.look({ window: 'My Game' });
  await computer.act({ window: 'My Game', actions: [{ type: 'wait', ms: 10 }] });
  assert.deepEqual(calls.at(-1).seen, { w: 40, h: 40, maxWidth: 1280 });
});

test('positions are checked against the picture the caller names, of that window only', async () => {
  const calls = [];
  const computer = fake(['*'], calls);
  const first = await computer.look({ window: 'My Game', maxWidth: 640 });
  await computer.look({ window: 'My Game' });
  const wait = [{ type: 'wait', ms: 10 }];
  await computer.act({ window: 'My Game', picture: first.picture, actions: wait });
  assert.deepEqual(calls.at(-1).seen, { w: 40, h: 40, maxWidth: 640 });
  for (const [window, picture] of [
    ['Bank', first.picture],
    ['My Game', 'unknown'],
  ])
    await assert.rejects(computer.act({ window, picture, actions: wait }), { code: 'CHANGED' });
});
