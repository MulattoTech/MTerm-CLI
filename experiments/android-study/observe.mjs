import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { promisify } from 'node:util';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
const direct = process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url;
const { units, samples } = direct
  ? { units: [], samples: [] }
  : JSON.parse(readFileSync(new URL('./fixture.json', import.meta.url), 'utf8'));
const words = (s) =>
  ' ' +
  s
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim() +
  ' ';
const names = units.map((unit) => ({ unit, key: words(unit.name) }));
function collection(raw) {
  const text = words(raw);
  if (
    /\b(opponents?|leaderboards?|battles|defeat|victory|campaign|your turn|enemy turn|guild|tap again|arena|loading)\b/.test(
      text,
    )
  )
    return;
  const detail =
    /\b(maximum for current character|current character rank|upgrade character|ascend character|character shards)\b/.test(
      text,
    );
  const context = text.includes(' collection ') || detail;
  if (!context) return;
  const hits = names.filter((n) => text.includes(n.key));
  if (!detail && !/\bcharacter\b/.test(text)) return;
  const unique = hits.length === 1 && detail && hits[0].key.trim().length >= 4;
  return {
    phase: 'collection_context',
    ...(unique ? { candidate: hits[0].unit.id } : {}),
  };
}
const commands = [['get-state'], ['shell', 'dumpsys', 'window'], ['exec-out', 'screencap', '-p']];
export function permitted(args, serial) {
  return (
    typeof serial === 'string' &&
    serial.length > 0 &&
    args[0] === '-s' &&
    args[1] === serial &&
    commands.some((cmd) => args.length === 2 + cmd.length && cmd.every((v, i) => v === args[i + 2]))
  );
}
export function classify(raw, controls, n) {
  const t = raw.toLowerCase().replace(/\s+/g, ' ');
  if (/payment|password|sign in|purchase|redeem code|credit card|verification code/.test(t))
    return 'sensitive';
  if ((/enemy turn/.test(t) && /your turn/.test(t)) || (/\bvictory\b/.test(t) && /\bdefeat\b/.test(t)))
    return 'ambiguous';
  if (/\bloading\b/.test(t)) return 'loading';
  if (!n && !controls) {
    if (/arena crate/.test(t)) return 'reward_candidate';
    if (
      /league|score|opponent/.test(t) &&
      /\b(victory|defeat)\b/.test(t) &&
      !/\b(victory|defeat) (bonus|condition|points|reward|requirement)/.test(t)
    )
      return /\bvictory\b/.test(t) ? 'victory_candidate' : 'defeat_candidate';
    if (/leaderboard/.test(t) && /battles/.test(t) && /opponent|refresh/.test(t)) return 'opponent_list';
    if (/by power/.test(t) && /continue|clear|5\s*\/\s*5/.test(t)) return 'deployment_candidate';
    return 'unknown';
  }
  if (/enemy turn/.test(t)) return 'enemy_banner';
  if (/your turn/.test(t)) return 'player_banner';
  if (controls && /tap again/.test(t)) {
    if (/end turn/.test(t)) return 'confirm_end_turn';
    if (/activate/.test(t)) return 'confirm_ability';
    return 'confirmation_pending';
  }
  return controls ? 'controls_visible' : n >= 2 ? 'board_possible' : 'unknown';
}
// Compare only the relative horizontal pattern of ten full bar markers.
// The camera may shift or zoom. Matching columns never establishes a board ID.
export function compareOpening(marks) {
  if (
    marks.length !== 10 ||
    marks.some(
      (m) =>
        !Number.isFinite(m.x) ||
        !Number.isFinite(m.width) ||
        m.width < 122 ||
        m.width > 147 ||
        !(m.support >= 35),
    )
  )
    return null;
  const sides = ['green', 'red'].map((c) =>
    marks
      .filter((m) => m.color === c)
      .map((m) => m.x + m.width / 2)
      .sort((a, b) => a - b),
  );
  if (sides.some((a) => a.length !== 5)) return null;
  const templates = samples.filter((s) => s.pvp);
  const compatible = [];
  for (const sample of templates) {
    const matches = [1, -1].some((flip) =>
      [0, 1].some((reverse) => {
        const xs = [0, 1].flatMap((i) =>
          sample.pvp.sides[i ^ reverse].map((p) => p[0] * flip).sort((a, b) => a - b),
        );
        const u = sides.flat(),
          left = Math.min(...xs),
          span = Math.max(...xs) - left;
        if (span <= 0) return false;
        const start = Math.min(...u),
          step = (Math.max(...u) - start) / span;
        return (
          step >= 70 && step <= 260 && xs.every((x, i) => Math.abs(start + (x - left) * step - u[i]) <= 12)
        );
      }),
    );
    if (matches) compatible.push({ board: sample.board, spawnSet: sample.pvp.index });
  }
  return { tested: templates.length, compatible, comparison: 'columns_only' };
}
export function describe(raw, controls, marks) {
  const phase = classify(raw, controls, marks.length);
  const wave = /\bnew\s+wave\s+after\b/i.test(raw) ? { waveCue: true } : {};
  if (phase === 'deployment_candidate') return { phase, ...wave };
  if (!controls && (phase === 'unknown' || phase === 'board_possible')) {
    const view = collection(raw);
    if (view) return view;
  }
  if (
    [
      'sensitive',
      'ambiguous',
      'unknown',
      'loading',
      'opponent_list',
      'reward_candidate',
      'victory_candidate',
      'defeat_candidate',
      'deployment_candidate',
    ].includes(phase)
  )
    return { phase };
  const cues = ['repair', 'mechanical', 'adaptive strategy', 'reanimator'].filter((w) =>
    raw.toLowerCase().includes(w),
  );
  const shapes = controls && !wave.waveCue ? compareOpening(marks) : null;
  return {
    phase,
    controls,
    ...wave,
    ...(shapes ? { columnComparison: shapes } : {}),
    green: marks.filter((m) => m.color === 'green').length,
    red: marks.filter((m) => m.color === 'red').length,
    cues,
  };
}
// A banner is a historical cue. Never infer whose turn it is from a missing UI,
// or a win, loss or casualty from a count change.
export function follow() {
  let lastBanner = null;
  let lastCandidate = null;
  let waveContext = false;
  return (view) => {
    const phase = view.phase;
    if (
      [
        'loading',
        'opponent_list',
        'collection_context',
        'victory_candidate',
        'defeat_candidate',
        'reward_candidate',
      ].includes(phase)
    )
      waveContext = false;
    if (view.waveCue) waveContext = true;
    if (waveContext) {
      view = { ...view, waveContext: true };
      delete view.columnComparison;
    }
    const prior = lastCandidate;
    lastCandidate = view.candidate ?? null;
    if (phase === 'collection_context') {
      lastBanner = null;
      const unit = prior && prior === lastCandidate ? units.find((x) => x.id === prior) : null;
      return unit
        ? {
            phase: 'character_sheet_candidate',
            reference: {
              id: unit.id,
              name: unit.name,
              movement: unit.movement,
              faction: unit.faction,
              traits: unit.traits,
            },
            source: 'local_reference',
            liveStatsVerified: false,
          }
        : { phase };
    }
    if (['sensitive', 'ambiguous', 'unknown'].includes(phase)) {
      lastBanner = null;
      return { phase };
    }
    const result = ['victory_candidate', 'defeat_candidate'].includes(phase) ? phase : null;
    if (result || ['loading', 'opponent_list', 'deployment_candidate', 'reward_candidate'].includes(phase))
      lastBanner = null;
    if (phase === 'player_banner') lastBanner = 'player';
    if (phase === 'enemy_banner') lastBanner = 'enemy';
    const pending =
      phase === 'confirm_ability'
        ? 'ability'
        : phase === 'confirm_end_turn'
          ? 'end_turn'
          : phase === 'confirmation_pending'
            ? 'unspecified'
            : null;
    return {
      ...view,
      lastBanner,
      pending,
      result,
      ...(Number.isInteger(view.green) ? { extraGreenMarkers: view.green > 5 } : {}),
    };
  };
}
export function healthMarks(f) {
  const candidates = [];
  for (let y = 140; y < 1620; y += 2) {
    let row = [],
      prev = -50;
    for (let x = 3; x < 1077; x += 2) {
      const [r, g, b] = f.rgb(x, y);
      const tag =
        r >= 112 && r <= 244 && g < 45 && b < 29 && r > g * 4
          ? 'red'
          : g >= 90 && r < 98 && b < 34 && g > 2 * r
            ? 'green'
            : '';
      if (!tag) continue;
      const [r2, g2, b2] = f.rgb(x, y + 3);
      if (Math.max(Math.abs(r - r2), Math.abs(g - g2), Math.abs(b - b2)) > 23) continue;
      const top = f.rgb(x, y - 4),
        bottom = f.rgb(x, y + 8);
      if (!(Math.min(...top) > 85 && Math.max(...top) - Math.min(...top) < 95 && Math.max(...bottom) < 70))
        continue;
      let q = row.at(-1);
      if (!q || x - prev > 16 || q.tag !== tag) {
        q = { x, y, tag, n: 0, last: x };
        row.push(q);
      }
      q.n++;
      q.last = x;
      prev = x;
    }
    for (const q of row) if (q.n >= 5 && q.last - q.x <= 155) candidates.push(q);
  }
  const result = [];
  for (const a of candidates.sort((a, b) => b.n - a.n)) {
    if (result.some((q) => Math.abs(q.y - a.y) < 9 && Math.abs(q.x - a.x) < 125 && q.tag === a.tag)) continue;
    result.push(a);
  }
  return result.map((a) => ({
    color: a.tag,
    x: a.x,
    y: a.y,
    width: a.last - a.x + 1,
    support: a.n,
  }));
}
const anchors = [
  [900, 1775, 'ffffb1'],
  [900, 1795, 'ffffb1'],
  [950, 1770, 'ffc875'],
  [920, 1790, 'ffbe6a'],
  [945, 1860, 'f3ae60'],
  [960, 1750, 'fdec9c'],
  [900, 1750, 'fdec9c'],
  [900, 1860, 'dd9451'],
  [945, 1840, 'dc9250'],
  [900, 1840, 'cf8248'],
  [1030, 1595, 'ffdb8a'],
  [980, 1595, 'ffffb1'],
  [965, 1615, 'ffd685'],
  [990, 1615, 'ffd685'],
  [1020, 1615, 'ffd685'],
];

async function watch(count) {
  const { MTERM_STUDY_ADB: adb, MTERM_STUDY_SERIAL: serial, MTERM_STUDY_REFERENCE: reference } = process.env;
  if (!adb || !serial) throw Error('Explicit device configuration required');
  if (reference) {
    const data = JSON.parse(readFileSync(reference, 'utf8'));
    names.push(...data.units.map((unit) => ({ unit, key: words(unit.name) })));
    units.push(...data.units);
    samples.push(...data.samples);
  }
  const { createAndroid } = await import('../../dist/android.js');
  const { decodeFrame } = await import('../../dist/android-vision.js');
  const step = follow();
  let png;
  const run = async (args, signal) => {
    if (!permitted(args, serial)) throw Error('Read-only device commands only');
    const output = await promisify(execFile)(adb, args, {
      timeout: 8000,
      signal,
      shell: false,
      encoding: 'buffer',
      windowsHide: true,
      maxBuffer: args[2] === 'exec-out' ? 20971520 : 1048576,
    });
    if (output.stderr.length) throw Error('Device rejected the read');
    if (args[2] === 'exec-out') png = output.stdout;
    return output.stdout;
  };
  const app = createAndroid(
    {
      label: 'Local Arena study',
      adb,
      serial,
      package: 'com.snowprintstudios.tacticus',
      width: 1080,
      height: 1920,
      control: false,
      ocr: true,
      preview: false,
      tolerance: 20,
      seconds: 180,
      actions: [],
      screens: [{ id: 'turn_controls', anchors }],
    },
    run,
  );
  if (app.status().canControl || app.tools.some((t) => t.name === 'mterm_android_act'))
    throw Error('Unexpected control');
  try {
    app.change('observe', app.status().revision);
    for (let i = 0; i < count; i++) {
      const reply = await app.call('mterm_android_observe', {});
      const r = reply.structuredContent;
      if (
        reply.isError ||
        !png ||
        r.observationId ||
        r.available?.length ||
        app.status().mode !== 'observe'
      ) {
        console.log(JSON.stringify({ phase: 'stopped', error: 'unavailable' }));
        process.exitCode = 1;
        break;
      }
      const raw = r.untrustedText || '';
      const controls = r.screen === 'turn_controls';
      const marks = healthMarks(decodeFrame(png));
      png = undefined;
      const view = step(describe(raw, controls, marks));
      console.log(JSON.stringify({ time: r.observedAt, ...view }));
      if (
        ['sensitive', 'ambiguous', 'victory_candidate', 'defeat_candidate', 'reward_candidate'].includes(
          view.phase,
        )
      )
        break;
      if (i + 1 < count) await delay(900);
    }
  } finally {
    png = undefined;
    app.stop();
  }
}
if (direct) {
  const count = process.argv[3] ?? '1';
  if (process.argv[2] !== '--observe' || process.argv.length > 4 || !/^([1-9]|[12][0-9]|30)$/.test(count)) {
    console.error('Usage: node observe.mjs --observe [1-30]');
    process.exitCode = 2;
  } else
    await watch(Number(count)).catch(() => {
      console.error('Stopped. Check app focus, display and device.');
      process.exitCode = 1;
    });
}
