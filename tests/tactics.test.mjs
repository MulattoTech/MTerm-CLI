// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import { centre, distance, moves, neighbours, odds, readBoard, tactics } from '../dist/shared/tactics.mjs';
import { planActions } from '../dist/shared/computer.mjs';

const raw = { cols: 7, rows: 7, origin: { x: 100, y: 100 }, step: { x: 60, y: 50 } };

test('cells map to the picture and a hex has six neighbours one step away', () => {
  for (const layout of ['rows', 'columns'])
    for (const shift of [1, -1]) {
      const board = readBoard({ ...raw, layout, shift });
      const around = neighbours(board, [3, 3]);
      assert.equal(around.length, 6, layout + shift);
      // The six cells are the six nearest on screen, too.
      const middle = centre(board, [3, 3]);
      for (const cell of around) {
        const at = centre(board, cell);
        assert.ok(Math.hypot(at.x - middle.x, at.y - middle.y) <= 66, layout + shift + cell);
        assert.equal(distance(board, [3, 3], cell), 1);
      }
    }
  assert.deepEqual(centre(readBoard(raw), [0, 1]), { x: 130, y: 150 });
  assert.equal(neighbours(readBoard({ ...raw, layout: 'square' }), [3, 3]).length, 4);
  assert.throws(() => centre(readBoard(raw), [7, 0]), { code: 'INVALID_ARGUMENT' });
});

test('moves respect walls, show what can be struck and what threatens', () => {
  const ask = { board: raw, from: [0, 3], move: 3, range: 1, enemies: [{ cell: [5, 3], move: 2, range: 1 }] };
  const open = moves(ask);
  assert.deepEqual(open.options[0].canStrike, [], 'too far to strike this turn');
  assert.deepEqual(open.options[0].threatenedBy, [], 'safe cells come first');
  assert.ok(open.options.some((o) => o.threatenedBy.length));
  const closer = moves({ ...ask, move: 4 });
  assert.deepEqual(closer.options[0].canStrike, [0]);
  const boxed = moves({ ...ask, blocked: neighbours(readBoard(raw), [0, 3]) });
  assert.equal(boxed.total, 1);
});

test('odds account for armour, piercing and variance, and repeat exactly', () => {
  assert.deepEqual(odds({ hits: 3, damage: 100, armour: 30, health: 210 }), {
    hits: 3,
    average: 210,
    low: 210,
    high: 210,
    killChance: 1,
  });
  assert.equal(odds({ hits: 2, damage: 100, armour: 1000, pierce: 0.4, health: 81 }).average, 80);
  const roll = { hits: 2, damage: 100, variance: 0.2, health: 200 };
  assert.deepEqual(odds(roll), odds(roll));
  assert.ok(odds(roll).killChance > 0.4 && odds(roll).killChance < 0.6);
});

test('actions can name cells, and the guide warns about spending', () => {
  const [tap, swipe] = planActions(
    [
      { type: 'click', cell: [1, 0] },
      { type: 'drag', cell: [0, 0], toCell: [2, 2], ms: 300 },
    ],
    raw,
  );
  assert.deepEqual([tap.x, tap.y], [160, 100]);
  assert.deepEqual([swipe.toX, swipe.toY], [220, 200]);
  assert.throws(() => planActions([{ type: 'click', cell: [1, 0] }]), { code: 'INVALID_ARGUMENT' });
  assert.match(tactics({ op: 'guide' }).playbook, /Never buy anything/);
});

test('the Tacticus profile applies its damage types and terrain', () => {
  const shot = { op: 'odds', game: 'tacticus', hits: 4, damage: 100, armour: 500, health: 1000, variance: 0 };
  const deals = (extra) => tactics({ ...shot, ...extra }).average;
  assert.equal(deals({ type: 'Power' }), 160);
  assert.equal(deals({ type: 'Heavy Round' }), 220);
  assert.equal(deals({ type: 'direct' }), 400);
  assert.equal(deals({ type: 'power', highGround: true }), 240);
  assert.equal(deals({ type: 'power', trench: true, highGround: true }), 80);
  assert.equal(deals({ type: 'power', tallGrass: true }), 80);
  assert.equal(deals({ type: 'power', tallGrass: true, melee: true }), 160);
  assert.equal(deals({ type: 'power', trench: true, targetVehicle: true }), 160);
  assert.throws(() => tactics({ ...shot, type: 'cheese' }), { code: 'INVALID_ARGUMENT' });
  assert.match(tactics({ op: 'guide', game: 'tacticus' }).rules, /accounts can be banned/);
  assert.equal(tactics({ op: 'guide' }).rules, undefined);
});

test('the lineup earns the most objective points, then the most power', () => {
  const roster = [
    { name: 'A', tags: ['imperial'], power: 90 },
    { name: 'B', tags: ['imperial'], power: 80 },
    { name: 'C', tags: ['imperial', 'flying'], power: 10 },
    { name: 'D', tags: ['chaos', 'flying'], power: 99 },
    { name: 'E', tags: ['imperial', 'psyker'], power: 20 },
  ];
  const ask = { op: 'lineup', roster, slots: 2, need: ['Imperial'], goals: [{ tag: 'flying', points: 50 }] };
  assert.deepEqual(tactics(ask).team, ['A', 'C']);
  const both = tactics({ ...ask, goals: [...ask.goals, { tag: 'psyker', points: 5 }] });
  assert.deepEqual([both.team, both.points, both.missed], [['E', 'C'], 55, []]);
  assert.deepEqual(tactics({ ...ask, ban: ['imperial'] }).team, []);
});

test('a weak member who meets two goals is not overlooked', () => {
  const roster = Array.from({ length: 14 }, (_, i) => ({
    name: 'S' + i,
    tags: [i % 2 ? 'a' : 'b'],
    power: 100 - i,
  }));
  roster.push({ name: 'Both', tags: ['a', 'b'], power: 1 });
  const goals = [
    { tag: 'a', points: 10 },
    { tag: 'b', points: 10 },
  ];
  assert.deepEqual(tactics({ op: 'lineup', roster, slots: 1, goals }).team, ['Both']);
});
