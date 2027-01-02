// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-owner-command (OpenAI / GPT-6; self-reported)
import nodeTest from 'node:test';

// Needs Windows (named pipes, DPAPI, whoami, NT paths).
const test = process.platform === 'win32' ? nodeTest : nodeTest.skip;
import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const exec = promisify(execFile);
const root = () => mkdtemp(join(tmpdir(), 'mterm-owner-cmd-'));
const moduleUrl = pathToFileURL(resolve('dist/conversation-retention-owner-command.js')).href;
async function invoke(folder, sid, ...args) {
  const ownerSidFile = join(folder, 'owner.sid');
  if (sid !== null) await writeFile(ownerSidFile, sid);
  const source = `import {runOwnerStatus} from ${JSON.stringify(moduleUrl)};
const result=await runOwnerStatus(${JSON.stringify({ localRoot: folder, ownerSidFile, args })});
process.stdout.write(result.output+'\\n');process.exitCode=result.exitCode;`;
  try {
    const res = await exec(process.execPath, ['--input-type=module', '-e', source], { timeout: 8000 });
    return { exitCode: 0, output: res.stdout.trim(), stderr: res.stderr };
  } catch (error) {
    return { exitCode: Number(error.code), output: (error.stdout ?? '').trim(), stderr: error.stderr ?? '' };
  }
}

test('missing or mismatched owner SID fails closed without local path output', async () => {
  const folder = await root();
  for (const sid of [null, 'S-1-5-21-2147483647-2147483647-2147483647-2147483647']) {
    const answer = await invoke(folder, sid, 'status');
    assert.equal(answer.exitCode, 1);
    assert.deepEqual(JSON.parse(answer.output), { ok: false, error: 'unauthorized' });
    assert.ok(!answer.output.includes(folder));
    assert.equal(answer.stderr, '');
  }
});

test('local entry point refuses request-selected paths and mutating commands', async () => {
  const entry = resolve('bin/chat-continuity-status.js');
  for (const args of [['--root', 'C:\\'], ['recover'], ['status', '--root', 'C:\\']]) {
    let output, code;
    try {
      const result = await exec(process.execPath, [entry, ...args], { timeout: 8000 });
      output = result.stdout;
      code = 0;
    } catch (error) {
      output = error.stdout;
      code = Number(error.code);
    }
    assert.equal(code, 2);
    assert.deepEqual(JSON.parse(output), { ok: false, error: 'invalid_request' });
  }
});

test('current Windows SID with pinned fixture returns only redacted read-only status', async () => {
  const folder = await root();
  const { stdout } = await exec('whoami.exe', ['/user', '/fo', 'csv', '/nh']);
  const sid = stdout.match(/S-1-(?:\d+-){2,}\d+/)?.[0];
  assert.ok(sid);
  const answer = await invoke(folder, sid, 'status');
  assert.equal(answer.exitCode, 0);
  assert.deepEqual(JSON.parse(answer.output), { ok: true, credential: 'missing', lock: 'absent' });
  assert.ok(!answer.output.includes(folder));
  assert.ok(!answer.output.includes(sid));
  assert.equal(answer.stderr, '');
});
