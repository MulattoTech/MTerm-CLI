// SPDX-License-Identifier: MIT
// AI-Change: 2026-12-31-orca-tool-packs (Anthropic / unknown; self-reported)
// Offline and model-free: gh is replaced by a local stand-in wherever a pack would reach GitHub.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { analyse, condense, importsUsed } from '../packs/src/shared/parse.mjs';
import { definitions, enclosing } from '../packs/src/code/lang.mjs';
import { parseDiff, rank, testNames } from '../packs/src/pr-review/diff.mjs';
import { claimed } from '../packs/src/shared/github.mjs';

const exec = promisify(execFile);
const repo = path.resolve(import.meta.dirname, '..');
const cli = path.join(repo, 'bin', 'mterm-cli.js');
const EXPECTED = {
  build: ['code__impact', 'code__read', 'orca__help', 'test-logs__failures'],
  review: ['code__impact', 'code__read', 'pr-review__bundle', 'test-logs__failures'],
  'fix-ci': ['code__impact', 'code__read', 'github__read', 'test-logs__failures'],
  lead: ['github__read', 'orca__help'],
  // Short names: Codex cannot call a tool by a name with dashes.
  codex: ['ci_failures', 'code_impact', 'code_read', 'github_read', 'mterm_find_tool', 'pr_review'],
};

let built;
/** One build shared by the tests that start real processes. */
const dist = () =>
  (built ??= (async () => {
    const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'mterm-orca-packs-')));
    await exec(process.execPath, [path.join(repo, 'packs', 'build.mjs'), '--out', dir]);
    return dir;
  })());
test.after(async () => {
  if (built) await fs.rm(await built, { recursive: true, force: true });
});
const call = async (dir, ...words) =>
  (
    await exec(
      process.execPath,
      [cli, 'packs', 'call', '--registry', path.join(dir, 'registry.json'), '--allow-exec', ...words],
      {
        cwd: dir,
      },
    )
  ).stdout;

async function session(command, args, body) {
  const child = spawn(command, args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  const waiting = new Map();
  let buffer = '';
  let errors = '';
  let id = 0;
  child.stderr.on('data', (d) => (errors += d));
  child.stdout.on('data', (d) => {
    buffer += d;
    for (let i; (i = buffer.indexOf('\n')) >= 0; buffer = buffer.slice(i + 1)) {
      const message = JSON.parse(buffer.slice(0, i));
      waiting.get(message.id)?.(message);
    }
  });
  const send = (method, params) =>
    new Promise((resolve) => {
      waiting.set(++id, resolve);
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });
  const closed = new Promise((resolve) => child.on('close', resolve));
  try {
    const hello = await send('initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'test', version: '1' },
    });
    child.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
    return await body(send, hello, () => errors);
  } finally {
    child.stdin.end();
    await closed;
  }
}

test('each job config starts MTerm with exactly its own tools and no native ones', async () => {
  const dir = await dist();
  await Promise.all(
    Object.entries(EXPECTED).map(async ([job, tools]) => {
      const config = JSON.parse(await fs.readFile(path.join(dir, 'clients', `${job}.mcp.json`), 'utf8'));
      assert.deepEqual(Object.keys(config.mcpServers), ['mterm']);
      const { command, args, alwaysLoad } = config.mcpServers.mterm;
      assert.equal(alwaysLoad, true);
      await session(command, args, async (send, hello, errors) => {
        const list = (await send('tools/list', {})).result.tools;
        assert.deepEqual(list.map((t) => t.name.replace('mterm_pack_', '')).sort(), tools);
        assert.equal(hello.result.serverInfo.name, 'mterm-cli');
        assert.equal(errors(), '');
        // The whole list is read by the model on every turn, so its size is part of the contract.
        assert.ok(
          JSON.stringify(list).length < (job === 'codex' ? 5200 : 4400),
          `${job} tool list is ${JSON.stringify(list).length} characters`,
        );
      });
      const toml = await fs.readFile(path.join(dir, 'clients', `${job}.codex.toml`), 'utf8');
      assert.ok(toml.includes(`args = [${args.map((a) => JSON.stringify(a)).join(', ')}]`));
    }),
  );
});

test('the packs-only host answers in plain text and the shell call prints the same text', async () => {
  const dir = await dist();
  const config = JSON.parse(await fs.readFile(path.join(dir, 'clients', 'lead.mcp.json'), 'utf8')).mcpServers
    .mterm;
  const viaMcp = await session(config.command, config.args, async (send) => {
    const r = (
      await send('tools/call', { name: 'mterm_pack_orca__help', arguments: { q: 'report my task done' } })
    ).result;
    assert.equal(r.isError, false);
    assert.equal(r.structuredContent, undefined);
    return r.content[0].text;
  });
  assert.match(viaMcp, /--type worker_done --task-id/);
  assert.equal((await call(dir, 'orca', 'help', 'q=report my task done')).trimEnd(), viaMcp);
});

test('packs-only refuses to start without packs or beside other tool options', async () => {
  const dir = await dist();
  const registry = path.join(dir, 'registry.json');
  const base = ['mcp', '--stdio', '--packs-only', '--root', dir];
  for (const args of [
    base,
    [...base, '--pack-registry', registry, '--allow-pack', 'code'],
    [...base, '--pack-registry', registry, '--allow-exec'],
    [...base, '--pack-registry', registry, '--allow-exec', '--allow-pack', 'code', '--allow-write'],
  ])
    await assert.rejects(exec(process.execPath, [cli, ...args]), (e) => /USAGE/.test(e.stderr));
});

test('packs call keeps the pack gates: approval, pins and typed input', async () => {
  const dir = await dist();
  const registry = path.join(dir, 'registry.json');
  const fails = (args, pattern) =>
    assert.rejects(exec(process.execPath, [cli, 'packs', 'call', ...args]), (e) => pattern.test(e.stderr));
  await fails(['--registry', registry, 'code', 'read', 'dir=.', 'want=x'], /PACK_DENIED/);
  await fails(['--registry', registry, '--allow-exec', 'code', 'nope'], /PACK_TOOL/);
  await fails(['--registry', registry, '--allow-exec', 'code', 'read', 'dirr=.'], /Inputs: dir, want/);
  await fails(
    ['--registry', registry, '--allow-exec', 'github', 'read', 'repo=a/b', 'numbers=x'],
    /USAGE: Invalid input/,
  );
  const copy = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'mterm-tampered-')));
  try {
    await exec(process.execPath, [path.join(repo, 'packs', 'build.mjs'), '--out', copy]);
    await fs.appendFile(path.join(copy, 'packs', 'code', 'worker.mjs'), '\n// changed after the pin\n');
    await fails(
      ['--registry', path.join(copy, 'registry.json'), '--allow-exec', 'code', 'read', 'dir=.', 'want=x'],
      /PACK_INTEGRITY/,
    );
  } finally {
    await fs.rm(copy, { recursive: true, force: true });
  }
});

const PYTEST_LOG = `2026-12-29T10:20:32.5Z ##[group]Run python -m pytest -q tests/unit
2026-12-29T10:20:32.6Z env:
2026-12-29T10:20:32.6Z ##[endgroup]
2026-12-29T10:20:33.0Z ${'.'.repeat(80)} [ 50%]
2026-12-29T10:23:50.8Z =================================== FAILURES ===================================
2026-12-29T10:23:50.8Z _________________________ ExportTests.test_deadline_shared _________________________
2026-12-29T10:23:50.8Z
2026-12-29T10:23:50.8Z     def test_deadline_shared(self):
${Array.from({ length: 30 }, (_, i) => `2026-12-29T10:23:50.8Z         setup_${i} = ${i}`).join('\n')}
2026-12-29T10:23:50.8Z         elapsed = time.monotonic() - started
2026-12-29T10:23:50.8Z >       self.assertTrue(entered.is_set())
2026-12-29T10:23:50.8Z E       AssertionError: False is not true
2026-12-29T10:23:50.8Z
2026-12-29T10:23:50.8Z tests/unit/test_export.py:73: AssertionError
2026-12-29T10:23:50.8Z ____________________________ test_second ____________________________
2026-12-29T10:23:50.8Z >       assert answer == 42
2026-12-29T10:23:50.8Z E       assert 41 == 42
2026-12-29T10:23:50.8Z tests/unit/test_other.py:9: AssertionError
2026-12-29T10:23:50.8Z =========================== short test summary info ============================
2026-12-29T10:23:50.8Z FAILED tests/unit/test_export.py::ExportTests::test_deadline_shared - AssertionError: False is not true
2026-12-29T10:23:50.8Z FAILED tests/unit/test_other.py::test_second - assert 41 == 42
2026-12-29T10:23:50.8Z 2 failed, 14158 passed in 196.94s (0:03:16)
2026-12-29T10:23:51.7Z ##[error]Process completed with exit code 1.
2026-12-29T10:23:51.8Z ##[group]Run actions/upload-artifact@v4
2026-12-29T10:23:52.8Z Artifact uploaded`;

test('test-logs keeps every failing test with its assertion and place, and says what it left out', async () => {
  const [step, ...rest] = analyse(PYTEST_LOG);
  assert.equal(rest.length, 0);
  assert.deepEqual(
    step.failures.map((f) => f.title),
    ['ExportTests.test_deadline_shared', 'test_second'],
  );
  const short = condense(step.failures[0].lines);
  assert.ok(short.lines.includes('E       AssertionError: False is not true'));
  assert.ok(short.lines.includes('tests/unit/test_export.py:73: AssertionError'));
  assert.ok(short.lines.includes('        elapsed = time.monotonic() - started'));
  assert.ok(short.hidden >= 20);

  const dir = await dist();
  const log = path.join(dir, 'job.log');
  await fs.writeFile(log, PYTEST_LOG);
  // Two small failures fit whole. With less room each keeps its assertion, and the answer says what is missing.
  const whole = await call(dir, 'test-logs', 'failures', `path=${log}`);
  assert.ok(whole.includes('setup_3 = 3') && !whole.includes('left out'), whole);
  const text = await call(dir, 'test-logs', 'failures', `path=${log}`, 'max=1500');
  for (const part of [
    'test_export.py::ExportTests::test_deadline_shared',
    'test_other.py::test_second',
    'assert 41 == 42',
    '2 failed, 14158 passed',
    'lines left out; test="test_deadline_shared" full=true',
  ])
    assert.ok(text.includes(part), part);
  assert.ok(!text.includes('upload-artifact'));
  const full = await call(
    dir,
    'test-logs',
    'failures',
    `path=${log}`,
    'test=test_deadline_shared',
    'full=true',
  );
  assert.ok(full.includes('setup_3 = 3') && !full.includes('41 == 42'));
});

test('test-logs shows one error once, and keeps the end of a failure that does not fit', async () => {
  const same = (n, at) =>
    [
      `____________________ T.test_${n} ____________________`,
      '',
      '    def setUp(self):',
      `>       self.assertEqual(self.store.profile("${n.length}")["version"], 1)`,
      '',
      'tests/test_store.py:27:',
      '_ _ _ _ _ _ _ _ _ _',
      `self = <store.Broken object at ${at}>`,
      '>       return self.bounds.run(fn)',
      `E       AttributeError: '<Broken at ${at}>' object has no attribute 'bounds'`,
      '',
      'app/store.py:102: AttributeError',
    ].join('\n');
  const deep = Array.from(
    { length: 60 },
    (_, i) =>
      `/opt/py/lib/python3.12/site-packages/sql/f${i}.py:${i + 1}: in step_${i}\n    return inner_${i}()`,
  );
  const log = [
    '=================================== FAILURES ===================================',
    same('first', '0x7f01'),
    same('second', '0x7f02'),
    same('third', '0x7f03'),
    '____________________ test_deadline ____________________',
    'tests/test_deadline.py:9: in test_deadline',
    '    client.ping()',
    ...deep,
    'E   TimeoutError: slow',
    '',
    'During handling of the above exception, another exception occurred:',
    '>       raise Refused("PING_TIMEOUT")',
    'E       app.errors.Refused: PING_TIMEOUT',
    'app/bounds.py:88: Refused',
    '=========================== short test summary info ============================',
    "FAILED tests/test_store.py::T::test_first - AttributeError: 'x'",
    "FAILED tests/test_store.py::T::test_second - AttributeError: 'x'",
    "FAILED tests/test_store.py::T::test_third - AttributeError: 'x'",
    'FAILED tests/test_deadline.py::test_deadline - app.errors.Refused',
    '========================= 4 failed, 10 passed in 3.10s =========================',
  ].join('\n');
  const dir = await dist();
  const file = path.join(dir, 'same.log');
  await fs.writeFile(file, log);
  const text = await call(dir, 'test-logs', 'failures', `path=${file}`);
  assert.equal(text.match(/no attribute 'bounds'/g).length, 1, text);
  assert.match(text, /Same error at the same place in 2 more: test_second; test_third/);
  assert.match(text, /client\.ping\(\)/);
  assert.match(text, /E {7}app\.errors\.Refused: PING_TIMEOUT\napp\/bounds\.py:88: Refused/);
  assert.ok(
    text.match(/site-packages/g).length < 5 && /\[\d+ lines left out; test="test_deadline"/.test(text),
    text,
  );
});

test('test-logs names the case of a sub-test and shows a short failure whole', async () => {
  const dir = await dist();
  const log = path.join(dir, 'subtest.log');
  await fs.writeFile(
    log,
    `=== FAILURES ===
_ NativeTests.test_bad_input_is_refused (options={'context_id': True}) _
self = <tests.NativeTests testMethod=test_bad_input_is_refused>
    def test_bad_input_is_refused(self):
        for options in ({"target_id": "PRIVATE"}, {"context_id": True}):
            with self.subTest(options=options):
>               self.assertEqual(self.snapshot(options), "FAILED")
E               AssertionError: 'TIMEOUT' != 'FAILED'
tests/unit/test_native.py:603: AssertionError
=== short test summary info ===
SUBFAILED(options={'context_id': True}) tests/unit/test_native.py::NativeTests::test_bad_input_is_refused - AssertionError: 'TIMEOUT' != 'FAILED'
1 failed, 20 passed in 2.11s
=== 807 passed in 979.84s (0:16:19) ===
`,
  );
  const text = await call(dir, 'test-logs', 'failures', `path=${log}`);
  assert.ok(
    text.includes("test_native.py::NativeTests::test_bad_input_is_refused (options={'context_id': True})"),
    text,
  );
  // The step went on with a second pytest run, which passed.
  assert.ok(text.includes('1 failed, 20 passed') && !text.includes('807 passed'), text);
  assert.ok(text.includes('def test_bad_input_is_refused') && !text.includes('left out'), text);
});

test("a failing test's own names are traced to the modules they come from", () => {
  const source = `import json
from pathlib import Path
from sqlalchemy import select
from services.operations.progress import (
    record_progress,  # writes
    unused,
)
from packages.store import Store as S, other
import packages.models as m
`;
  const lines = ['    store = S()', '>   record_progress(store, json.dumps({}), Path("x"), m.audit)'];
  assert.deepEqual(importsUsed(source, lines), [
    'services.operations.progress: record_progress',
    'packages.store: Store as S',
    'packages.models: as m',
  ]);
});

test('test-logs falls back to the loud lines and the end of a step it does not know', async () => {
  const dir = await dist();
  const log = path.join(dir, 'other.log');
  const noise = Array.from({ length: 300 }, (_, i) => `Get:${i} http://archive.example/noble/${i}`).join(
    '\n',
  );
  await fs.writeFile(
    log,
    `##[group]Run apt-get update\n##[endgroup]\n${noise}\nE: The repository is no longer signed.\nFailed to install browsers\n##[error]Process completed with exit code 1.\n`,
  );
  const text = await call(dir, 'test-logs', 'failures', `path=${log}`);
  assert.ok(text.includes('no longer signed') && text.includes('Failed to install browsers'));
  assert.ok(text.length < 1500);
});

test('code reads Python and TypeScript definitions with their real extent', () => {
  const py = [
    'import os',
    '',
    '@route(',
    '    "/x",',
    ')',
    'def handler(',
    '    a,',
    '    b=1,',
    '):',
    '    """Text with',
    'def fake(): in a string',
    '    """',
    '    return a',
    '',
    'class Box:',
    '    def open(self):',
    '        return 1',
    '',
    'LIMIT = 3',
  ];
  const defs = definitions('a.py', py).map((d) => [d.kind, d.name, d.start + 1, d.end + 1]);
  assert.deepEqual(defs, [
    ['def', 'handler', 3, 13],
    ['class', 'Box', 15, 17],
    ['def', 'open', 16, 17],
    ['const', 'LIMIT', 19, 19],
  ]);
  const ts = [
    'export type Kind =',
    "  | 'a'",
    "  | 'b'",
    'export const clean = (v: string) => {',
    "  return v.replace(/[{}'\"]/g, '');",
    '};',
    'export function View({ a }: { a: number }) {',
    "  const inner = () => { return <p>it's {a} / 2</p>; };",
    '  return inner();',
    '}',
  ];
  const found = definitions('a.tsx', ts).map((d) => [d.name, d.start + 1, d.end + 1]);
  assert.deepEqual(
    found.filter(([n]) => n !== 'inner'),
    [
      ['Kind', 1, 3],
      ['clean', 4, 6],
      ['View', 7, 10],
    ],
  );
  assert.equal(enclosing(definitions('a.py', py), 16).name, 'open');
});

test('code answers from the working tree, including files not added yet', async () => {
  const dir = await dist();
  const work = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'mterm-code-')));
  const git = (...args) => exec('git', ['-C', work, ...args]);
  try {
    await git('init', '-q');
    await fs.mkdir(path.join(work, 'pkg'));
    await fs.mkdir(path.join(work, 'tests'));
    await fs.writeFile(path.join(work, 'pkg', '__init__.py'), '');
    await fs.writeFile(path.join(work, 'pkg', 'core.py'), 'def total(items):\n    return sum(items)\n');
    await fs.writeFile(
      path.join(work, 'pkg', 'api.py'),
      'from pkg.core import total\n\ndef serve():\n    return total([1])\n',
    );
    await fs.writeFile(
      path.join(work, 'tests', 'test_core.py'),
      'from pkg.core import total\n\ndef test_total():\n    assert total([2]) == 2\n',
    );
    await git('add', '.');
    await fs.writeFile(
      path.join(work, 'pkg', 'fresh.py'),
      'from pkg import core\n\ndef again():\n    return core.total([3])\n',
    );
    const read = (...words) => call(dir, 'code', 'read', `dir=${work}`, ...words);
    const byName = await read('want=total');
    assert.match(byName, /== pkg\/core\.py:1-2 total\ndef total\(items\):\n {4}return sum\(items\)/);
    assert.match(byName, /pkg\/api\.py: serve 4/);
    assert.match(byName, /pkg\/fresh\.py: again 4/);
    assert.match(byName, /tests: tests\/test_core\.py \(2\)/);
    const impact = await call(dir, 'code', 'impact', `dir=${work}`, 'files=pkg/core.py');
    assert.match(impact, /imported by 2 source, 1 test files/);
    assert.match(impact, /tests to run first \(1\):\n {2}tests\/test_core\.py/);
    assert.match(await read('want=nothing here'), /no match/);
    const byPattern = await read(String.raw`want=^def\s+[\w]+\(\w*\):`);
    assert.match(byPattern, /pkg\/core\.py/);
    assert.match(byPattern, /pkg\/fresh\.py\n {2}again 3-4\n {4}3: def again/);
    assert.match(
      await read('want=core.total('),
      /core\.total\(\[3\]\)/,
      'a pattern that is no regex is text',
    );
    assert.match(await read('want=x', 'in=../..'), /^ERROR: path is outside/);
    assert.match(await read('want=../../etc/passwd'), /^ERROR: path is outside/);

    // Several things in one call; what was printed once is not printed again.
    const many = await read('want=pkg/core.py,api.py:3-4,pkg/fresh.py#again,pkg/core.py:1,nope.py');
    for (const part of [
      '== pkg/core.py (whole, 2 lines)',
      '== pkg/api.py:3-4\ndef serve():',
      '== pkg/fresh.py:3-4 again\ndef again():',
      '== pkg/core.py:1-2 (shown above)',
      'nope.py: no such file',
    ])
      assert.ok(many.includes(part), part);

    // The spellings that agents really use, and words that stand nowhere together.
    const loose = await read(
      'want=pkg/fresh.py:again,pkg/fresh.py def again,def again,where core.total is called',
    );
    assert.equal(loose.match(/def again\(\):/g).length, 1, loose);
    assert.equal(loose.match(/\(shown above\)/g).length, 2);
    assert.match(loose, /no match as one text/);

    // A long file gives the parts that matter whole and says what else it holds; nothing is dropped silently.
    const long = Array.from(
      { length: 80 },
      (_, i) => `def step_${i}(x):\n    y = x + ${i}\n    return y * ${i}\n`,
    );
    await fs.writeFile(path.join(work, 'pkg', 'long.py'), long.join('\n').repeat(3));
    const some = await read('want=pkg/long.py', String.raw`about=x \+ 7$`);
    assert.match(some, /def step_7\(x\):\n {4}y = x \+ 7\n {4}return y \* 7/);
    assert.ok(!some.includes('y = x + 8\n') && /\[other parts\]\n {2}1-3 def step_0\(x\)/.test(some));
    const start = await read('want=pkg/long.py', 'max=3000');
    assert.match(start, /^== pkg\/long\.py:1-\d+ of 957 lines/);
    assert.match(start, /\[not shown: \d+-957; ask with about="words"/);

    // A huge definition is cut, but not who uses it.
    await fs.writeFile(
      path.join(work, 'pkg', 'huge.py'),
      `def huge(x):\n${'    x += 1\n'.repeat(400)}    return x\n\ndef small():\n    return huge(1)\n`,
    );
    const huge = await read('want=huge', 'max=2500');
    assert.match(huge, /\[cut; "pkg\/huge\.py:\d+-402" shows the rest\]/);
    assert.match(huge, /huge is used in 1 source and 0 test files\n {2}pkg\/huge\.py: small 405/);
  } finally {
    await fs.rm(work, { recursive: true, force: true });
  }
});

const DIFF = `diff --git a/src/a.py b/src/a.py
index 111..222 100644
--- a/src/a.py
+++ b/src/a.py
@@ -1,2 +1,2 @@
-old = 1
+new = 2
 keep = 3
diff --git a/tests/test_a.py b/tests/test_a.py
new file mode 100644
--- /dev/null
+++ b/tests/test_a.py
@@ -0,0 +1,2 @@
+def test_new():
+    assert True
diff --git a/package-lock.json b/package-lock.json
--- a/package-lock.json
+++ b/package-lock.json
@@ -1 +1 @@
-1
+2
`;
test('pr-review finds a verdict that only the description claims', () => {
  const body =
    'Keep labels. Go to settings first.\n- The run passed 480 tests. Two independent\nreviewers returned GO on this commit.\n- A fresh build passed.';
  assert.equal(claimed(body), 'Two independent reviewers returned GO on this commit.');
  assert.equal(claimed('Reviewers can go through this in any order.'), '');
});

test('pr-review names what a long diff adds, with the line in the new file', () => {
  const [file] = parseDiff(`diff --git a/src/b.ts b/src/b.ts
--- a/src/b.ts
+++ b/src/b.ts
@@ -10,2 +10,5 @@ export class Old {
 const kept = 1;
-export function gone() {}
+export async function added(a: string) {}
+const arrow = async (b) => b;
+const plain = 2;
+  def python_style(self):
@@ -40 +43 @@
-x
+class Late {}
`);
  assert.deepEqual(file.defs, [['added:11', 'arrow:12', 'python_style:14'], ['Late:43']]);
});

test('pr-review orders source first, keeps every changed line reachable and names added tests', () => {
  const files = parseDiff(DIFF);
  assert.deepEqual(
    rank(files).map((f) => [f.path, f.kind, f.added, f.removed]),
    [
      ['src/a.py', 'source', 1, 1],
      ['tests/test_a.py', 'test', 2, 0],
      ['package-lock.json', 'generated', 1, 1],
    ],
  );
  assert.ok(files[0].text.includes('-old = 1\n+new = 2\n keep = 3'));
  assert.ok(files[1].text.endsWith('def test_new():\n    assert True'));
  assert.deepEqual(testNames(files[1]), ['test_new']);
});

test(
  'pr-review and github report state, stale verdicts and omissions from one GitHub answer',
  { skip: process.platform === 'win32' && 'the gh stand-in is a shell script' },
  async () => {
    const dir = await dist();
    const bin = path.join(dir, 'fake-bin');
    await fs.mkdir(bin, { recursive: true });
    const head = 'a'.repeat(40);
    const commits = {
      totalCount: 1,
      nodes: [
        {
          commit: {
            statusCheckRollup: {
              state: 'FAILURE',
              contexts: {
                totalCount: 2,
                nodes: [
                  { __typename: 'CheckRun', name: 'unit', conclusion: 'FAILURE', databaseId: 77 },
                  { __typename: 'CheckRun', name: 'lint', conclusion: 'SUCCESS', databaseId: 78 },
                ],
              },
            },
          },
        },
      ],
    };
    const pull = {
      number: 5,
      title: 'Fix totals (Refs #3)',
      state: 'OPEN',
      isDraft: false,
      mergeable: 'CONFLICTING',
      mergeStateStatus: 'DIRTY',
      reviewDecision: null,
      headRefOid: head,
      headRefName: 'fix',
      baseRefName: 'main',
      baseRefOid: 'b'.repeat(40),
      additions: 4,
      deletions: 2,
      changedFiles: 3,
      autoMergeRequest: null,
      labels: { nodes: [] },
      commits,
      updatedAt: '2026-12-31T00:00:00Z',
      timelineItems: { nodes: [] },
      body: '## Summary\nAdds up again.\n## Executed verification\nvery long evidence\n',
      closingIssuesReferences: {
        nodes: [
          {
            number: 3,
            repository: { nameWithOwner: 'o/r' },
            title: 'Totals are wrong',
            state: 'OPEN',
            body: '## Acceptance criteria\n- [ ] sums match\n## Provenance\nboilerplate',
          },
        ],
      },
      comments: {
        totalCount: 2,
        nodes: [
          {
            databaseId: 1,
            author: { login: 'r1' },
            createdAt: '2026-12-29T00:00:00Z',
            body: `Independent review GO on ${'c'.repeat(40)}`,
          },
          {
            databaseId: 2,
            author: { login: 'r2' },
            createdAt: '2026-12-30T00:00:00Z',
            body: `Review NO-GO on ${head}\n\nReviewer: session 12\nThe empty list case returns None since ${'d'.repeat(40)}.`,
          },
        ],
      },
      reviews: { nodes: [] },
      reviewThreads: {
        totalCount: 1,
        nodes: [
          {
            isResolved: false,
            isOutdated: false,
            path: 'src/a.py',
            line: 2,
            comments: { nodes: [{ author: { login: 'r2' }, body: 'What about zero?' }] },
          },
        ],
      },
    };
    const issue = {
      __typename: 'Issue',
      number: 3,
      title: 'Totals are wrong',
      issueState: 'OPEN',
      stateReason: null,
      updatedAt: '2026-12-31T00:00:00Z',
      body: '<!-- marker -->\n## Acceptance\n- sums match\n' + 'x'.repeat(9000),
      labels: { nodes: [{ name: 'bug' }] },
      assignees: { nodes: [] },
      comments: {
        totalCount: 5,
        nodes: [{ author: { login: 'r3' }, createdAt: '2026-12-31T00:00:00Z', body: 'Also for refunds.' }],
      },
      closedByPullRequestsReferences: {
        nodes: [
          { number: 5, state: 'OPEN', repository: { nameWithOwner: 'o/r' } },
          { number: 91, state: 'OPEN', repository: { nameWithOwner: 'other/private' } },
        ],
      },
      timelineItems: {
        nodes: [{}, { source: { number: 4, state: 'MERGED', repository: { nameWithOwner: 'o/r' } } }],
      },
      closedBy: { nodes: [] },
    };
    const done = {
      ...issue,
      number: 8,
      issueState: 'CLOSED',
      stateReason: 'COMPLETED',
      closedBy: {
        nodes: [
          {
            closer: {
              __typename: 'PullRequest',
              number: 7,
              pullState: 'MERGED',
              repository: { nameWithOwner: 'o/r' },
            },
          },
        ],
      },
    };
    const merged = {
      ...pull,
      number: 7,
      state: 'MERGED',
      mergedAt: '2026-12-31T10:20:30Z',
      commits: {
        nodes: [
          {
            commit: {
              statusCheckRollup: {
                state: 'FAILURE',
                contexts: {
                  totalCount: 2,
                  nodes: [
                    { name: 'gate', conclusion: 'FAILURE', databaseId: 1 },
                    { name: 'gate', conclusion: 'SUCCESS', databaseId: 2 },
                  ],
                },
              },
            },
          },
        ],
      },
    };
    const answer = {
      data: {
        repository: {
          pullRequest: pull,
          p5: pull,
          p3: issue,
          p7: merged,
          p8: done,
          mergeQueue: null,
          defaultBranchRef: null,
        },
      },
    };
    await fs.writeFile(path.join(bin, 'graphql.json'), JSON.stringify(answer));
    await fs.writeFile(path.join(bin, 'pr.diff'), DIFF);
    await fs.writeFile(
      path.join(bin, 'job.log'),
      '##[group]Run npm test\n##[endgroup]\nnot ok 3 sums an empty list\n##[error]Process completed with exit code 1.\n',
    );
    await fs.writeFile(
      path.join(bin, 'gh'),
      `#!/bin/sh\ncase "$*" in *contents/tests/unit/test_export.py*ref=${head}*) echo 'from app.export import entered';; *graphql*) cat '${bin}/graphql.json';; *jobs/77/logs*) cat '${bin}/job.log';; *) cat '${bin}/pr.diff';; esac\n`,
      { mode: 0o755 },
    );
    const env = { ...process.env, PATH: bin + path.delimiter + process.env.PATH };
    const run = async (...words) =>
      (
        await exec(
          process.execPath,
          [cli, 'packs', 'call', '--registry', path.join(dir, 'registry.json'), '--allow-exec', ...words],
          { env },
        )
      ).stdout;
    const review = await run('pr-review', 'bundle', 'repo=o/r', 'pr=5');
    for (const part of [
      'conflicting',
      'unit (job 77)',
      'NO-GO by r2',
      '(current head)',
      'The empty list case returns None since dddddddd.',
      'not ok 3 sums an empty list',
      'GO by r1',
      '(OLD HEAD)',
      'src/a.py:2',
      'What about zero?',
      'sums match',
      'Adds up again.',
      '+new = 2',
      'tests/test_a.py adds: test_new',
      'not shown: Executed verification',
      'package-lock.json (generated)',
    ])
      assert.ok(review.includes(part), part);
    assert.ok(
      !review.includes('session 12') &&
        !review.includes('boilerplate') &&
        !review.includes('very long evidence'),
    );
    assert.match(
      await run('pr-review', 'bundle', 'repo=o/r', 'pr=5', 'files=tests/test_a.py'),
      /def test_new\(\):\n {4}assert True/,
    );
    // A failing pytest in the same place: the answer also says where the test's own names come from.
    await fs.writeFile(path.join(bin, 'job.log'), PYTEST_LOG);
    assert.match(
      await run('pr-review', 'bundle', 'repo=o/r', 'pr=5'),
      /test_deadline_shared[^]*The test imports app\.export: entered\n/,
    );
    const old = await run('github', 'read', 'repo=o/r', 'numbers=7,8');
    for (const part of [
      'merged 2026-12-31 10:20 UTC',
      'checks: 1 ok; GitHub still shows a failed older run of gate',
      'issue #8 closed (completed)',
      'PRs: #7 merged (closed it), #5 open (closes it), #4 merged',
    ])
      assert.ok(old.includes(part), part);
    const status = await run('github', 'read', 'repo=o/r', 'numbers=5,3');
    assert.match(status, /1 FAILED: unit \(job 77\)/);
    assert.match(status, /review: NO-GO by r2 .*, 2026-12-30 00:00 UTC: "Review NO-GO on a+/);
    assert.match(status, /earlier verdicts, newest first: GO 2026-12-29/);
    for (const part of [
      'issue #3 open | Totals are wrong | [bug]',
      'PRs: #5 open (closes it), #4 merged',
      '- sums match',
      'comment by r3',
      'Also for refunds.',
      '[4 older comments]',
    ])
      assert.ok(status.includes(part), part);
    assert.ok(!status.includes('#91')); // a pull request of another repository
    assert.match(status, /\[\d+ more characters of text/);
    assert.ok(!status.includes('marker'));
  },
);

test('orca answers a job, a command and an unknown question without running Orca', async () => {
  const dir = await dist();
  const [job, command, group, unknown, question, before] = await Promise.all([
    call(dir, 'orca', 'help', 'q=worker was lost, retry?'),
    call(dir, 'orca', 'help', 'q=orca bot item show'),
    call(dir, 'orca', 'help', 'q=automations'),
    call(dir, 'orca', 'help', 'q=xyzzy frobnicate'),
    call(dir, 'orca', 'help', 'q=is release_unknown safe to ignore'),
    call(dir, 'orca', 'help', 'q=brief lead'),
  ]);
  assert.match(job, /--retry-of <dispatch_id>/);
  assert.match(command, /^orca bot item show <id> \[--after <eventId>\]/m);
  assert.match(group, /orca automations create: /);
  assert.match(unknown, /No good match for "xyzzy frobnicate".*Not guessing/);
  assert.match(question, /release_unknown/);
  // Two jobs fit, so neither is presented as the answer.
  assert.match(
    await call(dir, 'orca', 'help', 'q=worker status by dispatch id'),
    /No sure match[^]*worker-show/,
  );
  assert.match(before, /worker-start .*[^]*worker-release/);
  for (const text of [job, command, question]) assert.match(text, /source: /);
  for (const text of [job, command, group, unknown, question, before]) assert.match(text, /Orca 1\.4\.328/);
  assert.match(await call(dir, 'orca', 'help', 'q=brief nope'), /A brief is for one of/);
});

// Questions agents really asked while working as a Lead. Each has to lead with its command.
test('orca answers the questions agents ask about running workers', async () => {
  const dir = await dist();
  const asked = {
    'start-worker': /^orca orchestration worker-start .*--worktree new-child/m,
    'orchestration worker-read': /^orca orchestration worker-read --dispatch/m,
    'how do i answer a worker': /^orca orchestration reply --id/m,
    'see live workers': /^orca orchestration worker-list .*--terminal-state active/m,
    'peek at unread mail': /^orca orchestration check --peek/m,
    'orchestration worker commands': /worker-start[^]*worker-list[^]*worker-release/,
    'start a worker, retry a lost worker and report a task done':
      /^(?=[^]*worker-start .*new-child)(?=[^]*--retry-of)(?=[^]*--type worker_done)/,
  };
  for (const [q, want] of Object.entries(asked)) {
    const text = await call(dir, 'orca', 'help', `q=${q}`);
    assert.doesNotMatch(text, /No (sure|good) match/, q);
    assert.match(text, want, q);
    // Without this line an agent left <dispatch_id> standing although it had been given the id.
    assert.match(text, /Put the ids and names you were given in place of <\.\.\.>/, q);
  }
});

test('a build against the installed Orca answers for that version and refuses recipes it would reject', async () => {
  const source = path.join(repo, 'packs', 'src', 'orca');
  const read = async (f) => JSON.parse(await fs.readFile(path.join(source, f), 'utf8'));
  const pinned = (await Promise.all((await read('index.json')).commandFiles.map(read))).flat();
  const commands = pinned
    .filter((c) => c.c !== 'bot item show')
    .map((c) => ({
      command: c.c,
      aliases: c.a ?? [],
      summary: c.s,
      usage: c.u,
      flags: ['json', 'environment', ...[...c.u.matchAll(/--([a-z][a-z-]*)/g)].map((m) => m[1])],
      examples: c.e ?? [],
      notes: c.n ?? [],
    }));
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'mterm-orca-installed-'));
  const build = async (name, list) => {
    const file = path.join(base, `${name}.json`);
    await fs.writeFile(file, JSON.stringify({ version: '1.9.0', commands: list }));
    const args = [path.join(repo, 'packs', 'build.mjs'), '--out', path.join(base, name)];
    await exec(process.execPath, [...args, '--orca', file, '--packs', 'test-logs,orca']);
    return path.join(base, name);
  };
  try {
    const dir = await build('good', commands);
    assert.deepEqual((await fs.readdir(path.join(dir, 'packs'))).sort(), ['orca', 'test-logs']);
    const lead = JSON.parse(await fs.readFile(path.join(dir, 'clients', 'lead.mcp.json'), 'utf8'));
    assert.deepEqual(
      lead.mcpServers.mterm.args.filter((a, i, all) => all[i - 1] === '--allow-pack'),
      ['orca'],
    );
    assert.match(
      await call(dir, 'orca', 'help', 'q=start-worker'),
      /Orca 1\.9\.0.*Guide text is from 1\.4\.328/,
    );
    assert.match(
      await call(dir, 'orca', 'help', 'q=bot item show'),
      /Not in this Orca's own command list; facts from 1\.4\.328/,
    );
    const without = commands.filter((c) => c.command !== 'orchestration worker-release');
    await assert.rejects(
      build('bad', without),
      /would refuse these recipe lines[^]*close-worker: no such command/,
    );
  } finally {
    await fs.rm(base, { recursive: true, force: true });
  }
});

/** A folder laid out like an Orca install, just enough to read a version from. */
async function fakeOrca(dir, version) {
  const body = Buffer.from(JSON.stringify({ name: 'orca', version }));
  const header = Buffer.from(
    JSON.stringify({ files: { 'package.json': { size: body.length, offset: '0' } } }),
  );
  const padded = Math.ceil(header.length / 4) * 4;
  const head = Buffer.alloc(16);
  head.writeUInt32LE(4, 0);
  head.writeUInt32LE(padded + 8, 4);
  head.writeUInt32LE(padded + 4, 8);
  head.writeUInt32LE(header.length, 12);
  await fs.mkdir(path.join(dir, 'resources', 'bin'), { recursive: true });
  await fs.writeFile(path.join(dir, 'resources', 'bin', 'orca'), 'never run');
  await fs.writeFile(
    path.join(dir, 'resources', 'app.asar'),
    Buffer.concat([head, header, Buffer.alloc(padded - header.length), body]),
  );
  return path.join(dir, 'resources', 'bin');
}

test('orca says when its facts were checked on another version than the installed one', async () => {
  const dir = await dist();
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'mterm-orca-version-'));
  try {
    const ask = async (version) => {
      const bin = await fakeOrca(path.join(base, version), version);
      const args = ['packs', 'call', '--registry', path.join(dir, 'registry.json'), '--allow-exec'];
      const key = Object.keys(process.env).find((k) => k.toUpperCase() === 'PATH');
      const env = { ...process.env, [key]: bin };
      return (await exec(process.execPath, [cli, ...args, 'orca', 'help', 'q=worktree current'], { env }))
        .stdout;
    };
    const [same, newer] = await Promise.all([ask('1.4.328'), ask('1.5.0')]);
    assert.doesNotMatch(same, /1\.5\.0|could not be read/);
    assert.match(newer, /1\.4\.328[^]*1\.5\.0/);
  } finally {
    await fs.rm(base, { recursive: true, force: true });
  }
});

test('orca reads a local corpus only while it matches the manifest it was built against', async () => {
  const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'mterm-orca-corpus-')));
  const corpus = path.join(base, 'corpus');
  const out = path.join(base, 'out');
  try {
    const { DatabaseSync } = await import('node:sqlite');
    const { createHash } = await import('node:crypto');
    const rel = 'snapshots/site/quokka.md';
    const text = '# Quokka mode\n\nQuokka mode dims the sidebar at sunset.\n';
    const sha = createHash('sha256').update(text).digest('hex');
    await fs.mkdir(path.join(corpus, 'snapshots', 'site'), { recursive: true });
    await fs.mkdir(path.join(corpus, 'knowledge-v1'));
    await fs.writeFile(path.join(corpus, rel), text);
    await fs.writeFile(path.join(corpus, 'PUBLIC-MANIFEST.json'), JSON.stringify({ [rel]: sha }));
    const db = new DatabaseSync(path.join(corpus, 'knowledge-v1', 'search.sqlite'));
    // The tables knowledge-v1/query.py builds.
    db.exec(`create table meta(key text primary key,value text);
      create table files(path text primary key,sha256 text,scope text,kind text,url text,version text,commit_sha text,status text);
      create table sections(id text primary key,path text,start integer,end integer,heading text);
      create virtual table search using fts5(id UNINDEXED, heading, body, path, scope UNINDEXED, version UNINDEXED);
      insert into meta values('version', '1.4.328');`);
    const full = path.join(corpus, rel);
    db.prepare('insert into files values(?,?,?,?,?,?,?,?)').run(full, sha, 'web', '', '', '1.4.328', '', '');
    db.prepare('insert into sections values(?,?,1,3,?)').run('a', full, 'Quokka mode');
    db.prepare('insert into search values(?,?,?,?,?,?)').run('a', 'Quokka mode', text, rel, 'web', '1.4.328');
    db.close();
    await exec(process.execPath, [path.join(repo, 'packs', 'build.mjs'), '--out', out, '--corpus', corpus]);
    const ask = () => call(out, 'orca', 'help', 'q=quokka mode sunset');
    const found = await ask();
    assert.match(found, /dims the sidebar at sunset/);
    assert.match(found, /source: Orca website, snapshots\/site\/quokka\.md:1-3, may differ/);
    await fs.writeFile(path.join(corpus, rel), text.replace('dims', 'hides'));
    assert.match(await ask(), /No good match/, 'a changed file is not quoted');
    await fs.appendFile(path.join(corpus, 'PUBLIC-MANIFEST.json'), ' ');
    assert.match(await ask(), /No good match.*corpus.*chang/, 'a changed manifest closes the corpus');
  } finally {
    await fs.rm(base, { recursive: true, force: true });
  }
});

test('the committed examples are what the build writes, with the paths left open', async () => {
  const dir = await dist();
  const json = (v) => JSON.stringify(v).slice(1, -1);
  const open = (text) =>
    [
      [process.execPath, '<NODE_24>'],
      [dir, '<PACKS_OUT>'],
      [repo, '<MTERM_CLI>'],
    ]
      .reduce((t, [from, to]) => t.replaceAll(json(from), to), text)
      .replaceAll('\\\\', '/');
  for (const job of Object.keys(EXPECTED))
    for (const kind of ['mcp.json', 'codex.toml', 'dsh.yml']) {
      const built = open(await fs.readFile(path.join(dir, 'clients', `${job}.${kind}`), 'utf8'));
      const example = path.join(repo, 'packs', 'examples', `${job}.${kind}`);
      if (process.env.UPDATE_PACK_EXAMPLES) await fs.writeFile(example, built);
      assert.equal(built, (await fs.readFile(example, 'utf8')).replaceAll('\r\n', '\n'), `${job}.${kind}`);
    }
});

test('every recipe names only commands and flags that the captured Orca CLI has', async () => {
  const source = path.join(repo, 'packs', 'src', 'orca');
  const read = async (f) => JSON.parse(await fs.readFile(path.join(source, f), 'utf8'));
  const commands = (await Promise.all((await read('index.json')).commandFiles.map(read))).flat();
  const names = commands.map((c) => c.c).sort((a, b) => b.length - a.length);
  // Help drops these from every usage line because nearly all commands take them.
  const common = ['--environment', '--json', '--full', '--help'];
  for (const recipe of await read('recipes.json'))
    for (const line of recipe.text.split('\n').flatMap((l) => l.split('then: '))) {
      const text = /^orca (.+)$/.exec(line.trim())?.[1];
      if (!text) continue;
      const name = names.find((n) => text === n || text.startsWith(n + ' '));
      assert.ok(name, `${recipe.id}: ${line}`);
      const usage = commands.find((c) => c.c === name).u;
      for (const [flag] of text.matchAll(/--[a-z][a-z-]+/g))
        assert.ok(common.includes(flag) || usage.includes(flag), `${recipe.id}: ${name} has no ${flag}`);
    }
});

test('code does not follow a link out of the checkout', async () => {
  const dir = await dist();
  const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'mterm-code-link-')));
  const work = path.join(base, 'work');
  try {
    await fs.mkdir(path.join(base, 'outside'), { recursive: true });
    await fs.writeFile(
      path.join(base, 'outside', 'secret.py'),
      'def leaked_name():\n    return "OUTSIDE_TEXT"\n',
    );
    await fs.mkdir(work);
    await exec('git', ['-C', work, 'init', '-q']);
    // A junction on Windows needs no extra rights; elsewhere this is a directory link.
    await fs.symlink(path.join(base, 'outside'), path.join(work, 'linked'), 'junction');
    for (const want of ['linked/secret.py', 'linked/secret.py:1-2', 'leaked_name', 'OUTSIDE_TEXT']) {
      const text = await call(dir, 'code', 'read', `dir=${work}`, `want=${want}`);
      assert.doesNotMatch(text, /return "OUTSIDE_TEXT"/, want);
    }
    assert.doesNotMatch(await call(dir, 'code', 'read', `dir=${work}`, 'want=linked'), /secret\.py/);
    // A program named in the checkout's own git settings must not be started by a lookup.
    const mark = path.join(base, 'ran');
    const hook = path.join(base, 'hook.sh').replaceAll('\\', '/');
    await fs.writeFile(hook, `#!/bin/sh\necho ran > '${mark.replaceAll('\\', '/')}'\n`, { mode: 0o755 });
    await exec('git', ['-C', work, 'config', 'core.fsmonitor', hook]);
    await call(dir, 'code', 'read', `dir=${work}`, 'want=missing.py');
    await assert.rejects(fs.stat(mark), 'the checkout started its own program');
  } finally {
    await fs.rm(base, { recursive: true, force: true });
  }
});
