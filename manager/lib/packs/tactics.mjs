// SPDX-License-Identifier: MIT
// The reasoning a turn-based tactics game needs and a model does badly by eye: where each cell is on screen,
// what can be reached, who can strike whom, and the odds of a kill. Pure arithmetic; it touches nothing.
// The hex formulas follow the public "offset and cube coordinates" method.
import { PIERCE, RULES, VARIANCE } from './tacticus.mjs';

export class TacticsRefused extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}
const refuse = (message) => {
  throw new TacticsRefused('INVALID_ARGUMENT', message);
};
const num = (value, field, min, max, fallback) => {
  if (value === undefined && fallback !== undefined) return fallback;
  if (!Number.isFinite(value) || value < min || value > max) refuse(`${field} must be from ${min} to ${max}.`);
  return value;
};
const int = (value, field, min, max, fallback) => Math.round(num(value, field, min, max, fallback));

/** A board as the model measured it on the picture. */
export function readBoard(board) {
  if (!board || typeof board !== 'object') refuse('Give the board.');
  const layout = board.layout ?? 'rows';
  if (!['rows', 'columns', 'square'].includes(layout)) refuse('layout is rows, columns or square.');
  const shift = board.shift ?? 1;
  if (shift !== 1 && shift !== -1) refuse('shift is 1 or -1.');
  return {
    layout,
    shift,
    cols: int(board.cols, 'cols', 1, 40),
    rows: int(board.rows, 'rows', 1, 40),
    origin: { x: num(board.origin?.x, 'origin.x', 0, 20000), y: num(board.origin?.y, 'origin.y', 0, 20000) },
    step: { x: num(board.step?.x, 'step.x', 4, 2000), y: num(board.step?.y, 'step.y', 4, 2000) },
  };
}
const cellOf = (board, cell, field = 'cell') => {
  if (!Array.isArray(cell) || cell.length !== 2) refuse(`${field} is [column, row].`);
  return [int(cell[0], field, 0, board.cols - 1), int(cell[1], field, 0, board.rows - 1)];
};
const key = ([c, r]) => c + ',' + r;

/** Picture position of a cell's centre. */
export function centre(board, cell) {
  const [c, r] = cellOf(board, cell);
  const { origin, step, layout, shift } = board;
  const x = origin.x + c * step.x + (layout === 'rows' && r % 2 ? (shift * step.x) / 2 : 0);
  const y = origin.y + r * step.y + (layout === 'columns' && c % 2 ? (shift * step.y) / 2 : 0);
  return { x: Math.round(x), y: Math.round(y) };
}

const cube = (board, [c, r]) => {
  const along = board.layout === 'rows' ? r : c;
  const across = (board.layout === 'rows' ? c : r) - (along - board.shift * (along & 1)) / 2;
  return [across, along];
};
export function distance(board, a, b) {
  if (board.layout === 'square') return Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]);
  const [q1, r1] = cube(board, a);
  const [q2, r2] = cube(board, b);
  return (Math.abs(q1 - q2) + Math.abs(r1 - r2) + Math.abs(q1 + r1 - q2 - r2)) / 2;
}
export function neighbours(board, [c, r]) {
  const found = [];
  for (let dc = -1; dc <= 1; dc++)
    for (let dr = -1; dr <= 1; dr++) {
      const next = [c + dc, r + dr];
      if (next[0] < 0 || next[1] < 0 || next[0] >= board.cols || next[1] >= board.rows) continue;
      if (distance(board, [c, r], next) === 1) found.push(next);
    }
  return found;
}

/** Every cell a unit can walk to, with the steps it takes. Blocked cells cannot be entered. */
export function reachable(board, from, move, blocked = new Set()) {
  const steps = new Map([[key(from), 0]]);
  let edge = [from];
  for (let n = 1; n <= move; n++) {
    const next = [];
    for (const cell of edge)
      for (const side of neighbours(board, cell)) {
        if (steps.has(key(side)) || blocked.has(key(side))) continue;
        steps.set(key(side), n);
        next.push(side);
      }
    edge = next;
  }
  return [...steps].map(([id, cost]) => ({ cell: id.split(',').map(Number), steps: cost }));
}

/**
 * Where to move: every reachable cell, which enemies it lets you strike, and which enemies could strike
 * you there next turn. Safest and closest first.
 */
export function moves({ board: raw, from, move, range = 1, blocked = [], enemies = [] } = {}) {
  const board = readBoard(raw);
  const start = cellOf(board, from, 'from');
  if (!Array.isArray(blocked) || blocked.length > 400) refuse('blocked is a list of cells.');
  if (!Array.isArray(enemies) || enemies.length > 40) refuse('enemies is a list of at most 40.');
  const walls = new Set(blocked.map((c) => key(cellOf(board, c, 'blocked'))));
  const foes = enemies.map((e) => ({
    cell: cellOf(board, e?.cell, 'enemy cell'),
    move: int(e.move, 'enemy move', 0, 20, 0),
    range: int(e.range, 'enemy range', 1, 20, 1),
  }));
  const reach = int(range, 'range', 1, 20);
  const occupied = new Set([...walls, ...foes.map((f) => key(f.cell))]);
  occupied.delete(key(start));
  // Your own cell is empty once you have left it.
  const threat = foes.map((f) => {
    const others = new Set(occupied);
    others.delete(key(f.cell));
    const stands = reachable(board, f.cell, f.move, others).map((s) => s.cell);
    return (cell) => stands.some((s) => distance(board, s, cell) <= f.range);
  });
  const options = reachable(board, start, int(move, 'move', 0, 20), occupied).map(({ cell, steps }) => ({
    cell,
    steps,
    canStrike: foes.flatMap((f, i) => (distance(board, cell, f.cell) <= reach ? [i] : [])),
    threatenedBy: threat.flatMap((t, i) => (t(cell) ? [i] : [])),
  }));
  options.sort(
    (a, b) =>
      b.canStrike.length - a.canStrike.length || a.threatenedBy.length - b.threatenedBy.length || a.steps - b.steps,
  );
  return { options: options.slice(0, 60), total: options.length, note: 'By range only; check line of sight on screen.' };
}

/**
 * Damage of one attack: each hit varies, may crit, and armour stops part of it down to the piercing share.
 * With game "tacticus" the damage type gives the piercing share, and its terrain and trait rules can be named.
 * Blocks are not modelled, and each hit rolls its crit on its own.
 */
export function odds(input = {}) {
  const retail = input.game === 'tacticus';
  const type = input.type === undefined ? undefined : String(input.type).toLowerCase().replace(/[^a-z]/g, '');
  if (type !== undefined && !(retail && Object.hasOwn(PIERCE, type))) refuse('type needs game tacticus and a known name.');
  let hits = int(input.hits, 'hits', 1, 50);
  const damage = num(input.damage, 'damage', 0, 1e7);
  let armour = num(input.armour, 'armour', 0, 1e7, 0);
  let pierce = num(input.pierce, 'pierce', 0, 1, type === undefined ? 0 : PIERCE[type]);
  const variance = num(input.variance, 'variance', 0, 0.9, retail ? VARIANCE : 0);
  const critChance = num(input.critChance, 'critChance', 0, 1, 0);
  const critDamage = num(input.critDamage, 'critDamage', 0, 1e7, 0);
  const health = num(input.health, 'health', 1, 1e9);
  let multiplier = 1;
  if (retail) {
    if (type === 'direct') armour = 0;
    if (type === 'las' && input.heavyWeapon) pierce = Math.min(1, pierce * 1.5);
    if (type === 'melta' && input.targetVehicle) multiplier *= 1.5;
    // Vehicles and big targets get no cover, and grass only hides from ranged attacks.
    const exposed = input.targetVehicle || input.bigTarget;
    const trench = input.trench && !exposed;
    if (input.highGround && !trench) multiplier *= 1.5;
    if (trench) multiplier *= 0.5;
    if (input.razorWire) multiplier *= 1.5;
    if (input.tallGrass && !input.melee && !exposed) hits = Math.max(1, hits - 2);
  }
  let seed = 20270102;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647; // Same inputs, same answer.
  const through = (value) => Math.max(value - armour, value * pierce);
  const runs = 5000;
  const totals = [];
  for (let n = 0; n < runs; n++) {
    let total = 0;
    for (let h = 0; h < hits; h++) {
      let value = damage * (1 - variance + 2 * variance * random());
      const crit = random() < critChance;
      if (crit) value += critDamage;
      let dealt = through(value);
      if (retail && input.gravis && !crit) dealt = through(dealt);
      total += dealt * multiplier;
    }
    totals.push(total);
  }
  totals.sort((a, b) => a - b);
  const at = (share) => Math.round(totals[Math.floor(share * (runs - 1))]);
  return {
    hits,
    average: Math.round(totals.reduce((a, b) => a + b, 0) / runs),
    low: at(0.05),
    high: at(0.95),
    // Rounded down, so 1 only when every sample killed.
    killChance: Math.floor((totals.filter((t) => t >= health).length / runs) * 100) / 100,
  };
}

/**
 * The team that collects the most bonus points. Each goal asks for at least `count` members with a tag;
 * `need` tags every member must have, `ban` tags none may have. Ties go to the stronger team.
 */
export function lineup({ roster, slots = 5, need = [], ban = [], goals = [] } = {}) {
  const words = (value, field) => {
    if (!Array.isArray(value) || value.length > 30 || value.some((v) => typeof v !== 'string' || v.length > 40))
      refuse(`${field} is a list of tags.`);
    return value.map((v) => v.toLowerCase().trim());
  };
  if (!Array.isArray(roster) || !roster.length || roster.length > 60) refuse('roster lists 1 to 60 characters.');
  if (!Array.isArray(goals) || goals.length > 12) refuse('goals is a list of at most 12.');
  const size = int(slots, 'slots', 1, 6);
  const must = words(need, 'need');
  const never = words(ban, 'ban');
  const wanted = goals.map((g) => ({
    tag: words([g?.tag], 'goal tag')[0],
    count: int(g.count, 'goal count', 1, 6, 1),
    points: num(g.points, 'goal points', 0, 1e9, 1),
  }));
  const team = roster
    .map((c) => ({
      name: String(c?.name ?? '').slice(0, 60) || refuse('Every character needs a name.'),
      tags: words(c.tags ?? [], 'tags'),
      power: num(c.power, 'power', 0, 1e9, 0),
    }))
    .filter((c) => must.every((t) => c.tags.includes(t)) && !never.some((t) => c.tags.includes(t)))
    .sort((a, b) => b.power - a.power);
  const count = Math.min(size, team.length);
  if (!count) return { team: [], points: 0, met: [], missed: wanted.map((g) => g.tag), eligible: 0 };
  // Every team is covered: for each size and tally of goal tags, only the strongest way to reach it is kept.
  let states = new Map([['', { size: 0, tally: wanted.map(() => 0), power: 0, team: [] }]]);
  for (const member of team) {
    const next = new Map(states);
    for (const state of states.values()) {
      if (state.size === count) continue;
      const tally = state.tally.map((n, i) =>
        Math.min(wanted[i].count, n + (member.tags.includes(wanted[i].tag) ? 1 : 0)),
      );
      const id = state.size + 1 + ':' + tally.join();
      const power = state.power + member.power;
      if (!next.has(id) || power > next.get(id).power)
        next.set(id, { size: state.size + 1, tally, power, team: [...state.team, member.name] });
    }
    if (next.size > 100000) refuse('Too many goals to weigh at once; give fewer.');
    states = next;
  }
  let best;
  for (const state of states.values()) {
    if (state.size !== count) continue;
    const met = wanted.filter((g, i) => state.tally[i] >= g.count);
    const points = met.reduce((sum, g) => sum + g.points, 0);
    if (!best || points > best.points || (points === best.points && state.power > best.power))
      best = { points, power: state.power, met, team: state.team };
  }
  return {
    team: best.team,
    points: best.points,
    power: best.power,
    met: best.met.map((g) => g.tag),
    missed: wanted.filter((g) => !best.met.includes(g)).map((g) => g.tag),
    eligible: team.length,
  };
}

export const PLAYBOOK = `How to play a turn-based tactics game through the screen:
1. Resume: mterm_workspace for this game, then mterm_recall for its screens, board and rules. Create the workspace if new.
2. Look. Name the screen (menu, deployment, your turn, enemy turn, result) before acting.
3. Calibrate the board once per screen size: measure the centre of cell [0,0] and the spacing between cells on the
   picture, then look with that board to see the labels drawn. Adjust until every label sits in its cell. Remember it.
4. Read the whole board: your units and enemies with health, armour, move, range, abilities; terrain; objectives.
   Tap a unit to read its details rather than guessing. Check the turn limit and the win condition.
5. Plan the whole turn before the first tap. For each unit use mterm_tactics moves (pass occupied and impassable
   cells as blocked) and mterm_tactics odds. Prefer, in order: winning the objective; certain kills on the enemies
   that threaten most; focusing one target; ending out of enemy reach. Order attacks so uncertain ones go first.
6. Act one unit at a time, then look: confirm the move happened and re-plan if damage rolled high or low.
   Use wait_change while an animation or the enemy turn runs. Never repeat a tap blindly.
7. Learn: mterm_remember rules you observed (how armour works, ability ranges), and mterm_handoff before stopping.
Priorities, unless the owner says otherwise:
- Redeem codes: find current ones from official Tacticus channels or recent public lists, check which were already
  used with mterm_recall, enter them in the game's code box, and remember each result. Never enter account details.
- Events: read the restrictions and every optional objective and its points, then use mterm_tactics lineup with the
  roster to pick the team. Score as many objectives in one run as possible; do not give up a win for one of them.
- Arena: spend tokens before they cap. Check the ruleset, draft to the map, strike first from high ground or cover.
- Campaigns: clear the furthest open battle for all medals, then spend spare energy where upgrades are needed.
- Keep the roster (name, rank, level, power, traits) in memory and update it after upgrades.
Never buy anything, spend premium currency, accept terms or enter account details without asking the owner.`;

export function tactics({ op, ...input } = {}) {
  if (op === 'guide') return { playbook: PLAYBOOK, ...(input.game === 'tacticus' ? { rules: RULES } : {}) };
  if (op === 'moves') return moves(input);
  if (op === 'odds') return odds(input);
  if (op === 'lineup') return lineup(input);
  if (op === 'cells') {
    const board = readBoard(input.board);
    const cells = [];
    for (let r = 0; r < board.rows; r++)
      for (let c = 0; c < board.cols; c++) cells.push({ cell: [c, r], ...centre(board, [c, r]) });
    return { cells: cells.slice(0, 400), total: cells.length };
  }
  return refuse('op is guide, cells, moves, odds or lineup.');
}
