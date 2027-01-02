// SPDX-License-Identifier: MIT
// AI-Change: 2027-01-01-bench-deepseek-runners (Anthropic / Claude; self-reported)
// Offline and model-free: the harness is a local stand-in that speaks the same protocols.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const runs = path.resolve(import.meta.dirname, '..', 'packs', 'bench', 'runs');
const temp = () => fs.mkdtemp(path.join(os.tmpdir(), 'mterm-bench-'));
const node = (script, args, env = {}) =>
  exec(process.execPath, [path.join(runs, script), ...args], {
    env: { ...process.env, ACP_SETTLE_MS: '0', MIN_FREE_GB: '0', ...env },
  });
const commit = async (dir) => {
  await fs.mkdir(dir, { recursive: true });
  await exec('git', ['-C', dir, 'init', '-q']);
  const who = ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid'];
  await exec('git', ['-C', dir, ...who, 'commit', '-q', '--allow-empty', '-m', 'one']);
  return (await exec('git', ['-C', dir, 'rev-parse', 'HEAD'])).stdout.trim();
};

/** A harness in ACP mode: offers one model, asks for a permission during the task and says how it was answered. */
const AGENT = `
import readline from 'node:readline';
const send = (m) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\\n');
const MODEL = JSON.stringify(['deepseek-account', 'deepseek-flash']);
let prompt;
readline.createInterface({ input: process.stdin }).on('line', (l) => {
  const m = JSON.parse(l);
  if (m.method === 'initialize') send({ id: m.id, result: {} });
  if (m.method === 'session/new') send({ id: m.id, result: { sessionId: 's', configOptions: [{ id: 'model', options: [{ value: MODEL }] }] } });
  if (m.method === 'session/set_config_option') send({ id: m.id, result: {} });
  if (m.method === 'session/prompt') {
    prompt = m.id;
    const options = [{ kind: 'allow_once', optionId: 'yes' }, { kind: 'reject_once', optionId: 'no' }];
    send({ id: 'ask', method: 'session/request_permission', params: { toolCall: { title: 'leave the sandbox' }, options } });
  }
  if (m.id === 'ask') send({ id: prompt, result: { stopReason: m.result.outcome.optionId === 'no' ? 'end_turn' : 'granted' } });
});
`;

test('acp sends the task and refuses every permission request', async () => {
  const dir = await temp();
  try {
    await fs.writeFile(path.join(dir, 'agent.mjs'), AGENT);
    await fs.writeFile(path.join(dir, 'task.md'), 'Say nothing.\n');
    await fs.writeFile(path.join(dir, 'none.yml'), '[]\n');
    const { stdout } = await node('acp.mjs', [
      'run',
      path.join(dir, 'agent.mjs'),
      dir,
      path.join(dir, 'none.yml'),
      path.join(dir, 'task.md'),
    ]);
    assert.deepEqual(JSON.parse(stdout.trim()), { stop: 'end_turn', refused: ['leave the sandbox'] });
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('a paid series stops at the cap, a halt file or a changed checkout, before it starts a chat', async () => {
  const dir = await temp();
  try {
    const checkout = path.join(dir, 'checkouts', 'job');
    const head = await commit(checkout);
    const plan = [{ n: 1, job: 'job', arm: 'none', spec: 'x', patch: 'x', checkout: head }];
    await fs.writeFile(path.join(dir, 'runs.json'), JSON.stringify(plan));
    const series = (cap) => node('acp-series.mjs', [dir, path.join(dir, 'never-started.mjs'), cap, '1']);
    await assert.rejects(series('0'), /cap/);
    await fs.writeFile(path.join(dir, 'halt'), '');
    await assert.rejects(series('1'), /halt/);
    await fs.rm(path.join(dir, 'halt'));
    await fs.writeFile(path.join(checkout, 'stray.txt'), 'x');
    await assert.rejects(series('1'), /not clean/);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('prepare-router writes a pair per job, and one finder run for a job that needs the larger server', async () => {
  const dir = await temp();
  try {
    const out = path.join(dir, 'out');
    const jobs = {
      one: { task: ['Review pull request 7 of acme/app.'], key: { a: 'b' } },
      sums: { finder: true, task: ['Add.'], key: { a: 'b' } },
    };
    await fs.writeFile(path.join(dir, 'jobs.json'), JSON.stringify(jobs));
    for (const job of Object.keys(jobs)) await commit(path.join(out, 'checkouts', job));
    const upstream = path.join(dir, 'upstream.json');
    await node('prepare-router.mjs', [path.join(dir, 'dist'), out, path.join(dir, 'jobs.json'), upstream]);
    const plan = JSON.parse(await fs.readFile(path.join(out, 'runs.json'), 'utf8'));
    assert.deepEqual(
      plan.map((r) => `${r.job}/${r.arm}/${r.round}`),
      ['one/none/1', 'one/routed/1', 'sums/routed/1', 'one/routed/2', 'one/none/2', 'sums/routed/2'],
    );
    const routed = await fs.readFile(path.join(out, 'one-routed.md'), 'utf8');
    assert.match(routed, /pr_review/);
    assert.match(routed, /code_read/);
    assert.equal(
      await fs.readFile(path.join(out, 'one-none.md'), 'utf8'),
      'Review pull request 7 of acme/app.\n',
    );
    assert.match(await fs.readFile(path.join(out, 'routed.yml'), 'utf8'), /"--router", "--upstream"/);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

/** A harness that asks the stand-in model for one turn and runs nothing. */
const CLIENT = `
import readline from 'node:readline';
const body = { tools: [{ name: 'mcp__mterm__code_read' }], messages: [{ role: 'user', content: 'go' }] };
const r = await fetch(process.env.DEEPSEEK_BASE_URL + '/v1/messages', { method: 'POST', body: JSON.stringify(body) });
await r.text();
const model = JSON.stringify(['deepseek-official', 'deepseek-flash']);
readline.createInterface({ input: process.stdin }).on('line', (l) => {
  const m = JSON.parse(l);
  const result = m.method === 'session/new' ? { sessionId: 's', configOptions: [{ id: 'model', options: [{ value: model }] }] } : { stopReason: 'end_turn' };
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: m.id, result }) + '\\n');
});
`;

test('stand-in rehearses a run with a made-up key and lists what was called', async () => {
  const dir = await temp();
  try {
    await fs.mkdir(path.join(dir, 'profiles', 'acp'), { recursive: true });
    await fs.writeFile(path.join(dir, 'client.mjs'), CLIENT);
    await fs.writeFile(path.join(dir, 'task.md'), 'Read.\n');
    await fs.writeFile(path.join(dir, 'none.yml'), '[]\n');
    await fs.writeFile(
      path.join(dir, 'plan.json'),
      JSON.stringify([
        ['code_read$', { want: ['x'] }],
        ['missing$', {}],
      ]),
    );
    const { stdout } = await node('stand-in.mjs', [
      path.join(dir, 'client.mjs'),
      path.join(dir, 'profiles'),
      dir,
      path.join(dir, 'none.yml'),
      path.join(dir, 'task.md'),
      path.join(dir, 'plan.json'),
    ]);
    assert.match(stdout, /1 tools/);
    assert.match(stdout, /CALL mcp__mterm__code_read/);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
