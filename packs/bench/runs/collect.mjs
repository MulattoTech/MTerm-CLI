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
  return readLines(text);
}
const readLines = (text) =>
  text
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l));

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

/** What a run starts with: the tools offered and the size of its first request. */
export function start(events) {
  const tools = events.find((e) => e.type === 'request/header')?.data.header.tools ?? [];
  const first = events.find((e) => e.type === 'assistant/message' && e.data?.usage)?.data.usage;
  return {
    offered: tools.length,
    packsOffered: tools.filter((t) => t.name.includes('mterm_pack_')).length,
    firstRequest: first
      ? (first.cacheReadTokens ?? 0) + first.inputTokens + (first.cacheWriteTokens ?? 0)
      : 0,
  };
}

/** One assistant/message per model request. inputTokens leaves out what came from the cache. */
export function usage(events) {
  const sum = { requests: 0, hit: 0, miss: 0, out: 0 };
  for (const { type, data } of events) {
    if (type !== 'assistant/message' || !data?.usage) continue;
    sum.requests++;
    sum.hit += data.usage.cacheReadTokens ?? 0;
    sum.miss += data.usage.inputTokens + (data.usage.cacheWriteTokens ?? 0);
    sum.out += data.usage.outputTokens;
  }
  return sum;
}

if (process.argv[1] === import.meta.filename) {
  const [, , out, number, checkout, sessionsArg] = process.argv;
  const runs = JSON.parse(fs.readFileSync(path.join(out, 'runs.json'), 'utf8'));
  const run = runs.find((r) => r.n === Number(number));
  const own = path.join(out, 'jobs.json');
  const jobs = JSON.parse(
    fs.readFileSync(fs.existsSync(own) ? own : path.join(import.meta.dirname, 'jobs.json'), 'utf8'),
  );
  const sessions = path.resolve(sessionsArg ?? path.join(os.homedir(), '.dsh', 'sessions'));
  const folder = `--${path.resolve(checkout).replace(/[:\\/]+/g, '-')}--`;
  const log = path.join(out, 'results.jsonl');
  const rows = fs.existsSync(log) ? readLines(fs.readFileSync(log, 'utf8')) : [];
  // A checkout serves several runs in turn: take the sessions, subagents included, that no earlier run has claimed.
  // before.json lists the sessions of an earlier series in the same checkouts.
  const before = path.join(out, 'before.json');
  const claimed = new Set([
    ...rows.flatMap((r) => r.sessions),
    ...(fs.existsSync(before) ? JSON.parse(fs.readFileSync(before, 'utf8')) : []),
  ]);
  const found = fs
    .readdirSync(path.join(sessions, folder), { recursive: true })
    .filter((f) => f.endsWith('.jsonl.zstd') && !claimed.has(f));
  if (!found.length) throw new Error(`No new session in ${folder}. Has the run finished?`);
  const events = found.flatMap((f) => readSession(path.join(sessions, folder, f)));
  const used = usage(events);
  const times = events.map((e) => e.time).filter(Number.isFinite);
  const model = events.find((e) => e.type === 'request/header')?.data.header.config.model ?? 'deepseek-flash';
  const price = PRICE[model] ?? PRICE['deepseek-v4-pro'];
  const answerFile = path.join(checkout, 'answer.json');
  let answer;
  if (fs.existsSync(answerFile)) {
    const text = fs.readFileSync(answerFile, 'utf8').replace(/^\uFEFF/, '');
    try {
      answer = JSON.parse(text);
    } catch {
      // An unreadable answer scores zero.
    }
    // Moved, not copied: the next run in this checkout must not find it.
    fs.mkdirSync(path.join(out, 'answers'), { recursive: true });
    fs.renameSync(answerFile, path.join(out, 'answers', `${run.n}.json`));
  }
  const tools = {};
  for (const e of events) if (e.type === 'tool/call') tools[e.data.name] = (tools[e.data.name] ?? 0) + 1;
  const cost = (used.hit * price.hit + used.miss * price.miss + used.out * price.out) / 1e6;
  const row = {
    n: run.n,
    job: run.job,
    arm: run.arm,
    round: run.round,
    model,
    ...start(events),
    ...used,
    input: used.hit + used.miss,
    seconds: times.length ? Math.round((Math.max(...times) - Math.min(...times)) / 1000) : null,
    dollars: Number(cost.toFixed(5)),
    score: score(jobs[run.job].key, answer),
    tools,
    answered: answer !== undefined,
    sessions: found,
  };
  fs.appendFileSync(log, JSON.stringify(row) + '\n');
  const spent = [...rows, row].reduce((n, r) => n + r.dollars, 0);
  console.log(JSON.stringify({ ...row, sessions: found.length }));
  console.log(
    `Spent so far: $${spent.toFixed(4)} over ${rows.length + 1} runs. ${spent >= 4 ? 'STOP' : 'Stop at $4.'}`,
  );
}
