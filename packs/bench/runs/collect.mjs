// SPDX-License-Identifier: MIT
// Reads what one finished DeepSeek Harness run used and answered, scores it against the key and adds it to results.jsonl.
// The score comes from fixed patterns, so it cannot know or favour an arm.
// Usage: node packs/bench/runs/collect.mjs OUT_DIR RUN_NUMBER CHECKOUT_DIR [SESSIONS_DIR]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

// Off-peak dollars per million tokens, https://api-docs.deepseek.com/quick_start/pricing/ on 31 December 2026. Peak is double.
const PRICE = {
  'deepseek-flash': { hit: 0.003, miss: 0.15, out: 0.6 },
  'deepseek-v4-pro': { hit: 0.022, miss: 0.66, out: 1.98 },
};
const MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd]);

/** Sessions are written as many compressed frames one after another; Node reads only the first by itself. */
export function readSession(file) {
  const data = fs.readFileSync(file);
  let text = '';
  for (let at = 0; at < data.length;) {
    let end = data.indexOf(MAGIC, at + 4);
    for (;;) {
      const frame = data.subarray(at, end < 0 ? data.length : end);
      try {
        text += zlib.zstdDecompressSync(frame).toString('utf8');
        break;
      } catch (error) {
        if (end < 0) throw error;
        end = data.indexOf(MAGIC, end + 4);
      }
    }
    at = end < 0 ? data.length : end;
  }
  return text
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l));
}

export function score(key, answer) {
  const missed = [];
  let got = 0;
  for (const [name, want] of Object.entries(key)) {
    const value = typeof answer?.[name] === 'string' ? answer[name] : JSON.stringify(answer?.[name] ?? '');
    const ok = [want].flat().every((p) => {
      const insensitive = p.startsWith('(?i)') || p.startsWith('^');
      return new RegExp(p.replace('(?i)', ''), insensitive ? 'i' : '').test(value);
    });
    if (ok) got++;
    else missed.push(name);
  }
  return { got, of: Object.keys(key).length, missed };
}

export function usage(events) {
  const sum = { requests: 0, hit: 0, miss: 0, out: 0 };
  const walk = (v) => {
    if (!v || typeof v !== 'object') return;
    if (typeof v.inputTokens === 'number' && typeof v.outputTokens === 'number') {
      sum.requests++;
      sum.hit += v.cacheReadTokens ?? 0;
      sum.miss += v.inputTokens + (v.cacheWriteTokens ?? 0);
      sum.out += v.outputTokens;
      return;
    }
    for (const x of Object.values(v)) walk(x);
  };
  events.forEach(walk);
  return sum;
}

if (process.argv[1] === import.meta.filename) {
  const [, , out, number, checkout, sessionsArg] = process.argv;
  const run = JSON.parse(fs.readFileSync(path.join(out, 'runs.json'), 'utf8')).find(
    (r) => r.n === Number(number),
  );
  const jobs = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'jobs.json'), 'utf8'));
  const sessions = path.resolve(sessionsArg ?? path.join(os.homedir(), '.dsh', 'sessions'));
  const folder = `--${path.resolve(checkout).replace(/[:\\/]+/g, '-')}--`;
  const files = fs
    .readdirSync(path.join(sessions, folder), { recursive: true })
    .filter((f) => f.endsWith('.jsonl.zstd'))
    .map((f) => path.join(sessions, folder, f))
    .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
  const events = readSession(files[0]);
  const used = usage(events);
  const stamps = JSON.stringify(events).match(/"(?:timestamp|createdAt|time|at)":(1[78]\d{11})/g) ?? [];
  const times = stamps.map((s) => Number(s.split(':')[1]));
  const model = /"model":"(deepseek[^"]+)"/.exec(JSON.stringify(events))?.[1] ?? 'deepseek-flash';
  const price = PRICE[model] ?? PRICE['deepseek-v4-pro'];
  const answerFile = path.join(checkout, 'answer.json');
  let answer;
  try {
    answer = JSON.parse(fs.readFileSync(answerFile, 'utf8').replace(/^\uFEFF/, ''));
  } catch (error) {
    answer = undefined;
  }
  const tools = {};
  for (const [, name] of JSON.stringify(events).matchAll(/"(?:toolName|tool)":"([^"]+)"/g))
    tools[name] = (tools[name] ?? 0) + 1;
  const row = {
    n: run.n,
    job: run.job,
    arm: run.arm,
    round: run.round,
    model,
    ...used,
    input: used.hit + used.miss,
    seconds: times.length ? Math.round((Math.max(...times) - Math.min(...times)) / 1000) : null,
    dollars: Number(
      ((used.hit * price.hit + used.miss * price.miss + used.out * price.out) / 1e6).toFixed(5),
    ),
    score: score(jobs[run.job].key, answer),
    tools,
    answered: answer !== undefined,
  };
  fs.appendFileSync(path.join(out, 'results.jsonl'), JSON.stringify(row) + '\n');
  const all = fs
    .readFileSync(path.join(out, 'results.jsonl'), 'utf8')
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l));
  console.log(JSON.stringify(row, null, 1));
  console.log(
    `Spent so far: $${all.reduce((n, r) => n + r.dollars, 0).toFixed(4)} over ${all.length} runs. Stop at $4.`,
  );
}
