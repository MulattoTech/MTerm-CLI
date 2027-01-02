// SPDX-License-Identifier: MIT
// AI-Change: 2026-12-12-android-control
import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { createAndroid } from '../dist/android.js';

const WIDTH = 96;
const HEIGHT = 64;
const PROFILE = {
  label: 'Synthetic Android Lab',
  adb: path.resolve('adb.exe'),
  serial: 'emulator-5554',
  package: 'org.example.syntheticlab',
  width: WIDTH,
  height: HEIGHT,
  control: true,
  steps: 8,
  screens: [
    {
      id: 'home',
      anchors: [
        [1, 1, '1c3760'],
        [94, 1, '1c3760'],
        [1, 62, '1c3760'],
      ],
    },
    {
      id: 'menu',
      anchors: [
        [1, 1, '277da1'],
        [94, 1, '277da1'],
        [1, 62, '277da1'],
      ],
    },
    {
      id: 'squad',
      anchors: [
        [1, 1, '43aa8b'],
        [94, 1, '43aa8b'],
        [1, 62, '43aa8b'],
      ],
    },
    {
      id: 'turn',
      anchors: [
        [1, 1, 'f9c74f'],
        [94, 1, 'f9c74f'],
        [1, 62, 'f9c74f'],
      ],
    },
    {
      id: 'enemy_choice',
      anchors: [
        [1, 1, 'f9844a'],
        [94, 1, 'f9844a'],
        [1, 62, 'f9844a'],
      ],
    },
    {
      id: 'results',
      anchors: [
        [1, 1, '90be6d'],
        [94, 1, '90be6d'],
        [1, 62, '90be6d'],
      ],
    },
    {
      id: 'leaderboard',
      anchors: [
        [1, 1, '577590'],
        [94, 1, '577590'],
        [1, 62, '577590'],
      ],
    },
  ],
  actions: [
    { id: 'open_menu', from: 'home', to: 'menu', tap: [15, 52] },
    { id: 'choose_squad', from: 'menu', to: 'squad', tap: [26, 48] },
    { id: 'begin_turn', from: 'squad', to: 'turn', tap: [76, 53] },
    { id: 'select_enemy', from: 'turn', to: 'enemy_choice', tap: [66, 33] },
    { id: 'finish_encounter', from: 'enemy_choice', to: 'results', tap: [81, 54] },
    { id: 'open_leaderboard', from: 'results', to: 'leaderboard', tap: [74, 51] },
    { id: 'return_home', from: 'leaderboard', to: 'home', tap: [8, 7] },
  ],
};

const COLORS = Object.fromEntries(PROFILE.screens.map((screen) => [screen.id, screen.anchors[0][2]]));

test('documented synthetic lab profile is valid and observation-only by default', async () => {
  const sample = JSON.parse(await readFile('docs/examples/android-lab.json', 'utf8'));
  // The example names adb the Windows way, which other systems do not read as an absolute path.
  if (process.platform !== 'win32') sample.adb = path.resolve('adb');
  const agent = createAndroid(sample, async () => Buffer.alloc(0));
  assert.equal(agent.status().mode, 'off');
  assert.equal(agent.status().canControl, false);
  assert.deepEqual(
    agent.status().actions,
    PROFILE.actions.map(({ id }) => id),
  );
});

function crc32(data) {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const name = Buffer.from(type, 'ascii');
  const length = Buffer.alloc(4);
  const checksum = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  checksum.writeUInt32BE(crc32(Buffer.concat([name, data])));
  return Buffer.concat([length, name, data, checksum]);
}

// Every fixture is an original, generated RGB PNG: screen identity comes from
// the calibrated flat-color pixels at the corners, with no copied app imagery.
function pngFor(screenId) {
  const color = COLORS[screenId] ?? 'bd3154';
  const rgb = Buffer.from(color.match(/../g).map((part) => Number.parseInt(part, 16)));
  const scanlines = Buffer.alloc(HEIGHT * (WIDTH * 3 + 1));
  for (let y = 0; y < HEIGHT; y++) {
    const row = y * (WIDTH * 3 + 1);
    scanlines[row] = 0;
    for (let x = 0; x < WIDTH; x++) rgb.copy(scanlines, row + 1 + x * 3);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(WIDTH, 0);
  header.writeUInt32BE(HEIGHT, 4);
  header[8] = 8;
  header[9] = 2;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(scanlines)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function fixture({ popupAfterAction = false, uncertainAction = false } = {}) {
  const state = { screen: 'home', focus: PROFILE.package, gestures: [], popupAfterAction, uncertainAction };
  const agent = createAndroid(PROFILE, async (args) => {
    assert.deepEqual(args.slice(0, 2), ['-s', PROFILE.serial]);
    const command = args.slice(2);
    if (command[0] === 'get-state') return Buffer.from('device');
    if (
      command[0] === 'shell' &&
      command[1] === 'dumpsys' &&
      command[2] === 'window' &&
      (command[3] === undefined || command[3] === 'windows')
    ) {
      return Buffer.from(`  mCurrentFocus=Window{abc u0 ${state.focus}/.Main}`);
    }
    if (command[0] === 'exec-out' && command[1] === 'screencap' && command[2] === '-p')
      return pngFor(state.screen);
    if (command[0] === 'shell' && command[1] === 'input') {
      const action = PROFILE.actions.find((candidate) => {
        const expected =
          'tap' in candidate
            ? ['tap', ...candidate.tap.map(String)]
            : ['swipe', ...candidate.swipe.map(String)];
        return JSON.stringify(expected) === JSON.stringify(command.slice(2));
      });
      assert.ok(action, `Unexpected synthetic gesture: ${command.slice(2).join(' ')}`);
      state.gestures.push(action.id);
      if (state.uncertainAction) throw new Error('Synthetic ADB timeout after input dispatch');
      state.screen = state.popupAfterAction ? 'unexpected_popup' : action.to;
      return Buffer.alloc(0);
    }
    throw new Error(`Unexpected synthetic ADB command: ${command.join(' ')}`);
  });
  const enable = (mode = 'control') => agent.change(mode, agent.status().revision);
  const observe = () => agent.call('mterm_android_observe', {});
  const act = (action, observationId) => agent.call('mterm_android_act', { action, observationId });
  return { agent, state, enable, observe, act };
}

test('synthetic journey observes and verifies each named screen transition through home', async () => {
  const { agent, state, enable, observe, act } = fixture();
  assert.equal(agent.status().mode, 'off');
  enable();

  let view = await observe();
  assert.equal(view.isError, false);
  assert.equal(view.structuredContent.screen, 'home');
  assert.equal(view.structuredContent.width, WIDTH);
  assert.equal(view.structuredContent.height, HEIGHT);

  for (const action of PROFILE.actions) {
    assert.equal(view.structuredContent.screen, action.from);
    assert.ok(view.structuredContent.available.includes(action.id));
    assert.ok(view.structuredContent.observationId);
    const result = await act(action.id, view.structuredContent.observationId);
    assert.equal(result.isError, false, `${action.id}: ${JSON.stringify(result.structuredContent)}`);
    assert.equal(result.structuredContent.screen, action.to);
    assert.equal(result.structuredContent.verified, true);
    view = result;
  }

  assert.deepEqual(
    state.gestures,
    PROFILE.actions.map(({ id }) => id),
  );
  assert.equal(state.screen, 'home');
  assert.equal(agent.status().remaining, 1);
  assert.equal(agent.status().mode, 'control');
});

test('unexpected popup stops control and never guesses a recovery gesture', async () => {
  const { agent, state, enable, observe, act } = fixture({ popupAfterAction: true });
  enable();
  const initial = await observe();
  const result = await act('open_menu', initial.structuredContent.observationId);

  assert.equal(result.isError, true);
  assert.equal(result.structuredContent.error, 'ANDROID_UNVERIFIED');
  assert.match(result.structuredContent.message, /may have occurred/i);
  assert.deepEqual(state.gestures, ['open_menu']);
  assert.equal(agent.status().mode, 'off');
  assert.equal(agent.status().lastOutcome, 'ANDROID_UNVERIFIED');
  assert.equal((await observe()).isError, true);
  assert.equal(state.gestures.length, 1);
});

test('uncertain ADB input is not retried and requires manual inspection', async () => {
  const { agent, state, enable, observe, act } = fixture({ uncertainAction: true });
  enable();
  const initial = await observe();
  const result = await act('open_menu', initial.structuredContent.observationId);

  assert.equal(result.isError, true);
  assert.equal(result.structuredContent.error, 'ANDROID_UNVERIFIED');
  assert.match(result.structuredContent.message, /Inspect manually before retrying/);
  assert.deepEqual(state.gestures, ['open_menu']);
  assert.equal(agent.status().mode, 'off');
  assert.equal(agent.status().remaining, 0);
});
