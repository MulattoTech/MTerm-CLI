// SPDX-License-Identifier: MIT
// AI-Change: 2027-01-01-pack-router (Anthropic / Claude; self-reported)
// Offline and model-free: the larger MCP server is a local stand-in that echoes.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { parseHost } from '../dist/cli.js';
import { routeJob, routeLine, serverLine, shortNames } from '../dist/pack-router.js';
import { ToolFinder, readUpstream, signature } from '../dist/tool-finder.js';

const exec = promisify(execFile);
const repo = path.resolve(import.meta.dirname, '..');
const cli = path.join(repo, 'bin', 'mterm-cli.js');
const PACKS = ['test-logs', 'pr-review', 'orca'];

/** An MCP server that notes its start, echoes, answers with an error, asks its client something, or dies. */
const SERVER = `
import fs from 'node:fs';
import readline from 'node:readline';
fs.appendFileSync(process.argv[2], process.pid + '\\n');
const send = (m) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\\n');
const tools = ['start_process', 'echo_back', 'crash', 'slow', 'refuse'].map((name) => ({
  name, description: name === 'echo_back' ? 'Returns its words again.' : 'Test tool ' + name,
  inputSchema: { type: 'object', properties: { words: { type: 'string' } }, required: name === 'echo_back' ? ['words'] : [] },
}));
readline.createInterface({ input: process.stdin }).on('line', (l) => {
  const m = JSON.parse(l);
  if (m.method === 'initialize') send({ id: m.id, result: { protocolVersion: m.params.protocolVersion, capabilities: {}, serverInfo: { name: 'stand-in', version: '1' } } });
  if (m.method === 'tools/list') send({ id: m.id, result: { tools } });
  if (m.method === 'notifications/cancelled') fs.appendFileSync(process.argv[2], 'cancelled\\n');
  if (m.method !== 'tools/call') return;
  const { name, arguments: a } = m.params;
  if (name === 'crash') process.exit(1);
  if (name === 'refuse') return send({ id: m.id, error: { code: -32000, message: 'not allowed here' } });
  if (name === 'slow') return fs.appendFileSync(process.argv[2], 'slow\\n');
  send({ id: 'ask-1', method: 'roots/list' });
  process.stdout.write('not json\\n');
  // Split in two writes, as a pipe may do with any long answer.
  const text = JSON.stringify({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: 'echo: ' + a.words }] } }) + '\\n';
  process.stdout.write(text.slice(0, 20));
  setTimeout(() => process.stdout.write(text.slice(20)), 5);
});
`;
let shared;
const fixture = () =>
  (shared ??= (async () => {
    const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'mterm-router-')));
    await fs.writeFile(path.join(dir, 'server.mjs'), SERVER);
    await exec(process.execPath, [
      path.join(repo, 'packs', 'build.mjs'),
      '--out',
      dir,
      '--packs',
      PACKS.join(','),
    ]);
    await exec(process.execPath, [
      path.join(repo, 'packs', 'upstream.mjs'),
      ...['--name', 'stand-in', '--out', path.join(dir, 'upstream.json')],
      ...['--', process.execPath, path.join(dir, 'server.mjs'), path.join(dir, 'starts.txt')],
    ]);
    return dir;
  })());
test.after(async () => {
  if (shared) await fs.rm(await shared, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});
const starts = async (dir) => (await fs.readFile(path.join(dir, 'starts.txt'), 'utf8')).trim().split('\n');
const alive = (pid) => {
  try {
    process.kill(Number(pid), 0);
    return true;
  } catch {
    return false;
  }
};

async function host(dir, extra, body) {
  const args = [cli, 'mcp', '--stdio', '--packs-only', '--root', dir, '--allow-exec'];
  args.push('--pack-registry', path.join(dir, 'registry.json'), ...PACKS.flatMap((p) => ['--allow-pack', p]));
  const child = spawn(process.execPath, [...args, ...extra], { stdio: 'pipe', windowsHide: true });
  const closed = new Promise((resolve) => child.once('close', resolve));
  const waiting = new Map();
  let buffer = '';
  let errors = '';
  let id = 0;
  child.stderr.on('data', (d) => (errors += d));
  child.stdout.setEncoding('utf8').on('data', (d) => {
    buffer += d;
    for (let i; (i = buffer.indexOf('\n')) >= 0; buffer = buffer.slice(i + 1)) {
      const message = JSON.parse(buffer.slice(0, i));
      waiting.get(message.id)?.(message);
    }
  });
  const send = (m) => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n');
  const ask = (method, params) =>
    new Promise((resolve) => {
      waiting.set(++id, resolve);
      send({ id, method, params });
    });
  try {
    const { result } = await ask('initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'test', version: '0' },
    });
    send({ method: 'notifications/initialized' });
    const { tools } = (await ask('tools/list', {})).result;
    const find = async (args) => {
      const r = (await ask('tools/call', { name: 'mterm_find_tool', arguments: args })).result;
      return { text: r.content[0].text, isError: r.isError };
    };
    await body({ instructions: result.instructions, tools, find, send, lastId: () => id });
  } finally {
    child.stdin.end();
    assert.equal(await closed, 0, errors);
  }
  return errors;
}

test('rules name the pack tool for the jobs it is made for', () => {
  const pick = (text, packs = PACKS) => routeJob(text, packs).map((p) => [p.pack, p.args]);
  assert.deepEqual(
    pick('Independent non-author exact-head review of PR #2380 (issue #232), repository M-TechLabs/MJobs.'),
    [['pr-review', { repo: 'M-TechLabs/MJobs', pr: '2380' }]],
  );
  assert.deepEqual(
    pick('Hosted run 50383668291 job 155443123114 now fails with RuntimeError. Fix it in M-TechLabs/MJobs.'),
    [['test-logs', { job: '155443123114' }]],
  );
  assert.deepEqual(
    pick('CI is red on PR #12 of https://github.com/acme/app.git, run 52364418820. Find out why.'),
    [['test-logs', { repo: 'acme/app.git', run: '52364418820' }]],
  );
  // A rules file pasted ahead of the job doesn't count as its opening.
  const rules = 'role=reviewer\nTests may fail: read the CI logs.\n--- end worker-safety.txt ---\n';
  assert.deepEqual(pick(rules + 'Review PR #7 at its published head.'), [['pr-review', { pr: '7' }]]);
  assert.deepEqual(pick('Review PR #7 again.', ['test-logs']), []);
});

test('rules stay silent when a job does not clearly call for a pack', () => {
  for (const text of [
    '',
    'Add a dark theme to the settings page with unit tests.',
    'Never rerun failed CI jobs. Do not review PR #12. Implement issue #5.',
    'Review exact local commit 44a32ba1e over 0b5b7cbce. Report GO or NO-GO.',
    // The pack reads GitHub, and these reviews are of something else, or not reviews at all.
    'Independent review of PR #12. Review the unpublished candidate in this worktree.',
    'Independent read-only local review of PR #12 at its exact head.',
    'Review PR #12. No GitHub calls.',
    'Publish the exact-reviewed repair to PR #12.',
    'Resolve the reviewer NO-GO on PR #12 with a test-only repair.',
    // No run or job to read, a job that passed, and a review that only cites one.
    'PR #12 conflicts with main. Merge main and fix failed checks.',
    'Run 51961339898 job 160655233570 passed. Update the record.',
    'Review exact commit 44a32ba1e. It fixes the failure in job 160655233570.',
  ])
    assert.deepEqual(routeJob(text, PACKS), [], text);
  assert.equal(routeLine([]), '');
});

test('the line that Codex shows of a server holds the calls themselves, in names that work in its code', () => {
  const full = ['mterm_pack_test-logs__failures', 'mterm_pack_pr-review__bundle', 'mterm_pack_orca__help'];
  const line = serverLine(full);
  assert.equal(line, 'Before gh/git: ci_failures({repo,run}), pr_review({repo,pr}), orca_help({q}).');
  // Codex 0.180 cut a server's text after 84 characters.
  assert.ok(line.length <= 84, String(line.length));
  const more = [...full, 'mterm_pack_github__read', 'mterm_pack_code__read', 'mterm_pack_code__impact'];
  const crowded = serverLine(more);
  assert.ok(crowded.length <= 84, crowded);
  // Reading code costs a worker most, so it stays first with its inputs.
  assert.match(crowded, /^Before gh\/git: code_read\(\{dir,want\}\), ci_failures\b.*, pr_review\b/);
  for (const name of shortNames(more).values()) assert.match(name, /^[a-z][a-z0-9_]*$/);
  // Two names that would become one, or the finder's own, stay whole.
  const clash = ['mterm_pack_a-b__c', 'mterm_pack_a__b-c', 'mterm_pack_mterm__find-tool'];
  assert.deepEqual([...shortNames(clash).values()], clash);
});

test('for Codex the job line is the call itself', () => {
  const picks = routeJob('CI failed in run 52364418820 of https://github.com/acme/app. Why?', PACKS);
  const line = routeLine(picks, 'mterm');
  assert.equal(
    line,
    'Start with exec, no lookup needed, the name and inputs are complete: text((await tools.mcp__mterm__ci_failures({repo:"acme/app",run:52364418820})).content[0].text)',
  );
  assert.match(
    routeLine(routeJob('Review PR #7 at its published head.', PACKS), 'my-tools'),
    /tools\.mcp__my_tools__pr_review\(\{repo:OWNER_AND_NAME,pr:7\}\)/,
  );
  assert.equal(routeLine([], 'mterm'), '');
  const repo = (text, fallback) => routeJob(text, PACKS, fallback)[0]?.args.repo;
  assert.equal(repo('Review pull request 2318 of M-TechLabs/MJobs. Read only.'), 'M-TechLabs/MJobs');
  assert.equal(repo('Full review of M-TechLabs/MJobs PR #2304 at its exact head.'), 'M-TechLabs/MJobs');
  assert.equal(repo('Actions run 52287434799 of acme/app failed.'), 'acme/app');
  assert.equal(repo('Review PR #7 in services/applications/main.py'), undefined);
  assert.equal(repo('Review PR #7.', 'acme/app'), 'acme/app');
});

test('the standing sentence names the code and GitHub tools, after the call for the job', () => {
  const job = routeJob('Review PR #12 in repo acme/app.', PACKS);
  const both = { packs: [...PACKS, 'code', 'github'], dir: 'C:\\work\\app' };
  const codex = routeLine(job, 'mterm', both).split('\n');
  assert.match(codex[0], /^Start with exec, .*mcp__mterm__pr_review\(\{repo:"acme\/app",pr:12\}\)/);
  assert.equal(
    codex[1],
    'Two calls replace most of rg, Get-Content and gh here. Use them in exec as they stand, no lookup needed:',
  );
  assert.match(codex[2], /^text\(\(await tools\.mcp__mterm__code_read\(\{dir:"C:\/work\/app",want:\["some_/);
  assert.match(codex[3], /mcp__mterm__github_read\(\{repo:"acme\/app",numbers:\[12,34\]\}\)/);
  // Alone when no call fits, and only for the packs that are there.
  const alone = routeLine([], undefined, { packs: ['code'] });
  assert.match(
    alone,
    /^One MCP tool replaces most of Grep and Read here:\ncode_read \(dir "ABS_CHECKOUT", want/,
  );
  assert.ok(!alone.includes('github'));
  assert.match(
    routeLine([], 'mterm', { packs: ['github'] }),
    /^One call replaces most of gh here\. Use it in exec as it stands, .*:\ntext.*"OWNER\/NAME"/,
  );
  assert.equal(routeLine([], 'mterm', { packs: PACKS }), '');
});

test('route command prints one line, or nothing', async () => {
  const dir = await fixture();
  const job = path.join(dir, 'job.md');
  await fs.writeFile(job, 'Review PR #12 in repo acme/app.\n');
  const run = async (...args) => (await exec(process.execPath, [cli, 'packs', 'route', ...args])).stdout;
  assert.equal(await run(job), 'Start with the MCP tool pr_review (repo=acme/app, pr=12).\n');
  assert.equal(JSON.parse(await run('--json', job))[0].pack, 'pr-review');
  assert.equal(await run('--packs', 'orca', job), '');
  assert.match(await run('--packs', 'orca,code', '--dir', dir, job), /^One MCP tool replaces/);
  await assert.rejects(run('--dir', 'relative', job), /USAGE|packs route/);
  await assert.rejects(run(), /USAGE|packs route/);
});

test('router options are refused where they make no sense', () => {
  const base = ['--stdio', '--root', repo, '--allow-exec', '--pack-registry', path.join(repo, 'r.json')];
  const packs = [...base, '--allow-pack', 'orca', '--packs-only'];
  assert.equal(parseHost(packs).router, false);
  assert.equal(parseHost([...packs, '--router', '--show-pack', 'orca']).router, true);
  for (const args of [
    [...base, '--allow-pack', 'orca', '--router'],
    [...packs, '--upstream', path.join(repo, 'u.json')],
    [...packs, '--show-pack', 'orca'],
    [...packs, '--router', '--show-pack', 'code'],
    [...packs, '--router', '--upstream', 'relative.json'],
  ])
    assert.throws(() => parseHost(args), { code: 'USAGE' });
});

test('without --router the packs-only host is unchanged', async () => {
  const dir = await fixture();
  await host(dir, [], ({ instructions, tools }) => {
    assert.match(instructions, /^These few tools were picked for your job\. When one fits, call it first,/);
    assert.deepEqual(
      tools.map((t) => t.name),
      ['mterm_pack_test-logs__failures', 'mterm_pack_pr-review__bundle', 'mterm_pack_orca__help'],
    );
  });
});

test('the finder reaches every tool that is not listed, and starts the larger server only when needed', async () => {
  const dir = await fixture();
  const upstream = ['--router', '--upstream', path.join(dir, 'upstream.json')];
  const before = (await starts(dir)).length;
  await host(dir, upstream, async ({ instructions, tools, find }) => {
    assert.match(
      instructions,
      /^Before gh\/git: ci_failures\(.* mterm_find_tool finds .* When one fits, call it first,/,
    );
    assert.deepEqual(tools.map((t) => t.name).slice(-1), ['mterm_find_tool']);
    assert.ok(!JSON.stringify(tools).includes('echo_back'));
    const found = await find({ q: 'run a shell command' });
    assert.match(found.text, /^start_process: .*\n {2}args \{words\?: string\}/);
    assert.match((await find({ q: 'why did CI fail in run 52364418820' })).text, /^ci_failures \(already/);
    assert.match((await find({ q: 'read github issue 5' })).text, /^In your shell: gh issue view/);
    assert.match((await find({ q: 'qwertyuiop' })).text, /No tool matches.*echo_back/);
    assert.match((await find({})).text, /Give q/);
    assert.equal((await starts(dir)).length, before, 'searching must not start the server');

    assert.deepEqual(await find({ tool: 'echo_back' }), {
      text: 'echo_back needs words. args {words: string}',
      isError: true,
    });
    const words = 'ü'.repeat(70000);
    assert.ok((await find({ tool: 'echo_back', args: { words } })).text === 'echo: ' + words);
    // The name as another client would write it.
    assert.equal((await find({ tool: 'mcp__stand-in__echo-back', args: { words: 'b' } })).text, 'echo: b');
    assert.equal((await starts(dir)).length, before + 1, 'one server for the whole chat');
    const refused = await find({ tool: 'refuse' });
    assert.ok(refused.isError && /not allowed here/.test(refused.text));

    const crashed = await find({ tool: 'crash' });
    assert.ok(crashed.isError && /UPSTREAM_STOPPED/.test(crashed.text));
    assert.equal((await find({ tool: 'echo_back', args: { words: 'again' } })).text, 'echo: again');
    assert.equal((await starts(dir)).length, before + 2);
    assert.match((await find({ tool: 'nothing_like_it' })).text, /^No tool is called nothing_like_it/);
  });
  const pids = (await starts(dir)).filter((l) => /^\d+$/.test(l));
  assert.ok(!pids.some(alive), 'the larger server ends with its host');
});

test('cancelling a call tells the larger server', async () => {
  const dir = await fixture();
  await host(
    dir,
    ['--router', '--upstream', path.join(dir, 'upstream.json')],
    async ({ find, send, lastId }) => {
      await find({ tool: 'echo_back', args: { words: 'up' } });
      const reached = async (word) => {
        for (let i = 0; i < 300 && !(await starts(dir)).includes(word); i++)
          await new Promise((resolve) => setTimeout(resolve, 50));
        assert.ok((await starts(dir)).includes(word), word);
      };
      void find({ tool: 'slow' });
      // A call that is cancelled before it reaches the server has nothing to cancel there.
      await reached('slow');
      send({ method: 'notifications/cancelled', params: { requestId: lastId() } });
      await reached('cancelled');
    },
  );
});

test('a pack can be left out of the list and still be found and run', async () => {
  const dir = await fixture();
  await host(dir, ['--router', '--show-pack', 'orca'], async ({ tools, find }) => {
    assert.deepEqual(
      tools.map((t) => t.name),
      ['orca_help', 'mterm_find_tool'],
    );
    assert.match((await find({ q: 'review pull request 5' })).text, /pr_review: Everything/);
    const ran = await find({
      tool: 'mterm_pack_test-logs__failures',
      args: { path: path.join(dir, 'server.mjs') },
    });
    assert.ok(ran.text.length > 0);
  });
});

test('a missing, broken or unstartable larger server leaves the packs working', async () => {
  const dir = await fixture();
  const file = path.join(dir, 'bad.json');
  await fs.writeFile(file, '{"schemaVersion":2}');
  await assert.rejects(readUpstream(file), { code: 'UPSTREAM_FILE' });
  for (const bad of [file, path.join(dir, 'missing.json')]) {
    const errors = await host(dir, ['--router', '--upstream', bad], async ({ tools, instructions }) => {
      assert.equal(tools.length, 4);
      assert.doesNotMatch(instructions, /any MTerm tool/);
    });
    assert.match(errors, /MTerm upstream unavailable/);
  }
  const good = JSON.parse(await fs.readFile(path.join(dir, 'upstream.json'), 'utf8'));
  await fs.writeFile(file, JSON.stringify({ ...good, command: path.join(dir, 'no-such-program') }));
  await host(dir, ['--router', '--upstream', file], async ({ find }) => {
    const answer = await find({ tool: 'echo_back', args: { words: 'x' } });
    assert.ok(answer.isError && /did not start/.test(answer.text));
  });
});

test('a schema is shown as one short line', () => {
  assert.equal(
    signature({
      properties: {
        mode: { enum: ['a', 'b'] },
        list: { type: 'array', items: { type: 'string' } },
        path: { type: 'string' },
      },
      required: ['path'],
    }),
    '{path: string, mode?: "a"|"b", list?: [string]}',
  );
  assert.deepEqual(new ToolFinder([]).search('anything'), []);
});
