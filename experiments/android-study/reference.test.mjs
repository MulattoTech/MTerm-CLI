import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
test('a wave announcement blocks Arena comparisons even after that prompt leaves', () => {
  const step = follow();
  const board = {
    phase: 'controls_visible',
    green: 5,
    red: 5,
    columnComparison: { tested: 2, compatible: [] },
  };
  assert.equal(step({ phase: 'controls_visible', waveCue: true, red: 0, green: 5 }).result, null);
  assert.equal(step({ phase: 'board_possible', red: 6, green: 5 }).waveContext, true);
  assert.equal(step(board).columnComparison, undefined);
  assert.equal(step({ phase: 'unknown' }).phase, 'unknown');
  assert.equal(step(board).columnComparison, undefined);
  step({ phase: 'loading' });
  assert.equal(step(board).columnComparison.tested, 2);
});
import { describe, follow, compareOpening } from './observe.mjs';
test('cross-mode comparison uses the PvP spawn set, never the event start', () => {
  const refData = ref();
  const shared = refData.samples.filter((s) => s.arenaPool);
  for (const sample of shared) {
    assert.equal(sample.pvp.index, 1);
    assert.ok(sample.pvp.differsFromRecorded);
    assert.equal(sample.pvp.sides.length, 2);
    for (const side of sample.pvp.sides) assert.equal(side.length, 5);
  }
  const sample = shared.find((s) => s.board === 'training-a');
  const mock = sample.pvp.sides.flatMap((side, i) =>
    side.map(([column, row]) => ({
      color: i ? 'red' : 'green',
      x: 100 + column * 176,
      y: 1200 - row * 100,
      width: 133,
      support: 45,
    })),
  );
  const shape = compareOpening(mock);
  assert.deepEqual(
    shape.compatible.map((v) => v.board),
    ['training-a'],
  );
  assert.equal(shape.tested, 2);
  assert.equal(compareOpening(mock.slice(1)), null);
  assert.equal(compareOpening([...mock, { ...mock[2] }]), null);
  assert.equal(compareOpening(mock.map((v, i) => (i ? v : { ...v, width: 12 }))), null);
  const early = compareOpening(mock.map((m, i) => (i === 2 ? { ...m, x: m.x + 42 } : m)));
  assert.deepEqual(early.compatible, []);
});
test('distinguish wave cues from a game mode and from a turn banner', () => {
  assert.equal(describe('New Wave after this turn BY POWER CLEAR', false, []).waveCue, true);
  assert.equal(describe('New wave after this turn', true, []).phase, 'controls_visible');
  assert.equal(describe('New wave after this turn', true, []).waveCue, true);
  assert.equal(describe('By power clear', false, []).waveCue, undefined);
  assert.equal(describe('Password New wave after this turn', true, []).waveCue, undefined);
});
const ref = () => JSON.parse(readFileSync(new URL('./fixture.json', import.meta.url), 'utf8'));
test('names need corroboration and continuity', () => {
  const step = follow();
  const d = (raw) => step(describe(raw, false, []));
  assert.equal(d('Collection Rare Character Rowan Alchemist').phase, 'collection_context');
  assert.equal(d('Collection Rare Character Rowan Alchemist').phase, 'collection_context');
  assert.equal(d('Rowan Alchemist Maximum for current Character').reference, undefined);
  const r = d('Rowan Alchemist Maximum for current Character');
  assert.equal(r.phase, 'character_sheet_candidate');
  assert.equal(r.reference.name, 'Rowan');
  assert.equal(r.reference.movement, 3);
  assert.equal(r.reference.faction, 'Meadow');
  assert.equal(d('Sequoia collection').reference, undefined);
  assert.equal(d('Rowan Alchemist collection character').reference, undefined);
  assert.equal(d('Marlow Character Collection Rare').reference, undefined);
  assert.equal(d('Marlow Character Collection Rare').phase, 'collection_context');
  for (let i = 0; i < 2; i++)
    assert.equal(
      d('MARLOW Rare Maximum for current Character Collection').phase,
      i ? 'character_sheet_candidate' : 'collection_context',
    );
  assert.equal(
    d('Collection Character Ice-Bird and ROWAN Maximum for current character').reference,
    undefined,
  );
  assert.equal(
    d('Collection Character Ice-Bird and ROWAN Maximum for current character').reference,
    undefined,
  );
  assert.equal(
    d('Maximum for current character ROWAN Alchemist opponent Battles Leaderboards Collection').phase,
    'opponent_list',
  );
  assert.deepEqual(d('redeem code Rowan Alchemist Collection'), {
    phase: 'sensitive',
  });
  assert.equal(d('Rowan').phase, 'unknown');
});
test('fixture facts remain distinct from live abilities or control', () => {
  const step = follow();
  const v = () => step(describe('Collection Character Maximum for current character Ice Bird', false, []));
  v();
  const r = v();
  assert.equal(r.reference.name, 'Ice-Bird');
  assert.ok(r.reference.traits.includes('Flying'));
  assert.equal('available' in r, false);
  assert.equal('observationId' in r, false);
  assert.equal(step(describe('Ash your turn', true, [{ color: 'red' }])).phase, 'player_banner');
});
