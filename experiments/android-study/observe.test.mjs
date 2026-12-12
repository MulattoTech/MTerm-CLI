import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import { classify, healthMarks, permitted, describe, follow } from './observe.mjs';
test('synthetic Arena examples distinguish summons, previews, and post-match rewards', () => {
  assert.equal(classify('Blessed Arena Crate Tier 1', false, 0), 'reward_candidate');
  assert.equal(classify('BY POWER Clear CONTINUE 5/5', false, 0), 'deployment_candidate');
  assert.equal(classify('Victory bonus league points', false, 0), 'unknown');
  assert.equal(classify('TAP AGAIN to END TURN', true, 0), 'confirm_end_turn');
  assert.equal(classify('select an opponent', false, 0), 'unknown');
  const step = follow();
  assert.equal(step({ phase: 'player_banner' }).lastBanner, 'player');
  assert.equal(step({ phase: 'controls_visible', green: 5, red: 5 }).lastBanner, 'player');
  const action = step({ phase: 'confirm_ability', green: 7, red: 1 });
  assert.equal(action.pending, 'ability');
  assert.equal(action.extraGreenMarkers, true);
  const occluded = step({ phase: 'controls_visible', green: 5, red: 0 });
  assert.equal(occluded.pending, null);
  assert.equal(occluded.result, null);
  assert.equal(step({ phase: 'enemy_banner' }).lastBanner, 'enemy');
  assert.equal(step({ phase: 'loading' }).lastBanner, null);
  assert.equal(step({ phase: 'reward_candidate' }).result, null);
  assert.equal(step({ phase: 'victory_candidate' }).result, 'victory_candidate');
  assert.deepEqual(step({ phase: 'sensitive' }), { phase: 'sensitive' });
});
test('board text is never a command or proof of a game result by itself', () => {
  assert.equal(classify('victory bonus', false, 0), 'unknown');
  assert.equal(classify('Your turn', true, 5), 'player_banner');
  assert.equal(classify('Enemy Turn', false, 4), 'enemy_banner');
  assert.equal(classify('tap again to activate', true, 5), 'confirm_ability');
  assert.equal(classify('Tap again to end turn', true, 3), 'confirm_end_turn');
  assert.equal(classify('tap again to activate', false, 0), 'unknown');
  assert.equal(classify('YOUR TURN ENEMY TURN', true, 6), 'ambiguous');
  assert.equal(classify('Victory league score opponent', false, 0), 'victory_candidate');
  assert.equal(classify('victory defeat league opponent', false, 0), 'ambiguous');
  assert.equal(classify('loading 60%', false, 0), 'loading');
  assert.equal(classify('Enter payment password', true, 3), 'sensitive');
  assert.equal(classify('Leaderboards Battles Refresh Opponents', false, 0), 'opponent_list');
  assert.equal(classify('your turn', false, 0), 'unknown');
  assert.equal(classify('', false, 3), 'board_possible');
  assert.equal(classify('', true, 0), 'controls_visible');
  assert.equal(classify('', false, 0), 'unknown');
});
test('only exact read commands to the calibrated serial pass', () => {
  const pre = ['-s', 'emulator-5554'];
  for (const parts of [['get-state'], ['shell', 'dumpsys', 'window'], ['exec-out', 'screencap', '-p']])
    assert.ok(permitted([...pre, ...parts], pre[1]));
  for (const args of [
    ['-s', 'elsewhere', 'get-state'],
    [...pre, 'shell', 'input', 'tap', '1', '2'],
    [...pre, 'get-state', 'x'],
    [...pre, 'shell', 'dumpsys window'],
  ])
    assert.equal(permitted(args, pre[1]), false);
});
test('detect bar shapes, exclude isolated spots and preserve uncertainty', () => {
  const frame = {
    rgb(x, y) {
      if ((x >= 30 && x < 160) || (x >= 200 && x < 330)) {
        if (y === 396) return [190, 190, 190];
        if (y >= 400 && y <= 406) return x < 160 ? [180, 15, 0] : [45, 158, 0];
      }
      if (x === 12 && y === 742) return [186, 16, 0];
      return [0, 0, 0];
    },
  };
  const marks = healthMarks(frame);
  assert.equal(marks.length, 2);
  assert.deepEqual(marks.map((a) => a.color).sort(), ['green', 'red']);
  const o = describe('UNKNOWN PRIVATE NAME', true, marks);
  assert.equal(o.phase, 'controls_visible');
  assert.equal(o.green, 1);
  assert.equal(o.red, 1);
  assert.equal(JSON.stringify(o).includes('PRIVATE'), false);
  assert.equal(describe('Enemy Turn', false, []).phase, 'unknown');
  assert.deepEqual(describe('redeem code', true, marks), {
    phase: 'sensitive',
  });
});

test('running the study requires an explicit bounded observation request', () => {
  const script = fileURLToPath(new URL('./observe.mjs', import.meta.url));
  for (const args of [[], ['1'], ['--observe', '31'], ['--observe', '0'], ['--observe', '1', 'more']]) {
    const r = spawnSync(process.execPath, [script, ...args], { env: {}, encoding: 'utf8' });
    assert.equal(r.status, 2, r.stderr);
  }
  assert.equal(permitted(['-s', undefined, 'get-state']), false);
});
