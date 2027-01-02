// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-consent-command (OpenAI / GPT-6; self-reported)
import nodeTest from 'node:test';

// Needs Windows (named pipes, DPAPI, whoami, NT paths).
const test = process.platform === 'win32' ? nodeTest : nodeTest.skip;
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, symlink } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { DurableGapAuthority } from '../dist/conversation-retention-authority.js';

const exec = promisify(execFile);
const root = () => mkdtemp(join(tmpdir(), 'mterm-consentcmd-'));
const moduleUrl = pathToFileURL(resolve('dist/conversation-retention-owner-command.js')).href;
async function invoke(folder, sidFile, ...args) {
  const source = `import {runOwnerGapConsentStatus} from ${JSON.stringify(moduleUrl)};
const result=await runOwnerGapConsentStatus(${JSON.stringify({ localRoot: folder, ownerSidFile: sidFile, args })});
process.stdout.write(result.output+'\\n');process.exitCode=result.exitCode;`;
  try {
    const r = await exec(process.execPath, ['--input-type=module', '-e', source], { timeout: 8000 });
    return { code: 0, output: r.stdout.trim() };
  } catch (e) {
    return { code: Number(e.code), output: (e.stdout ?? '').trim() };
  }
}
async function actualSid() {
  const { stdout } = await exec('whoami.exe', ['/user', '/fo', 'csv', '/nh']);
  const sid = stdout.match(/S-1-(?:\d+-){2,}\d+/)?.[0];
  assert.ok(sid);
  return sid;
}
test('consent owner command rejects all mutating and extra arguments before disk', async () => {
  const folder = await root(),
    sidFile = join(folder, 'owner.sid');
  for (const args of [['grant'], ['revoke'], ['exclude', 'abc'], ['status', '--root', 'C:\\'], []]) {
    const result = await invoke(folder, sidFile, ...args);
    assert.equal(result.code, 2);
    assert.deepEqual(JSON.parse(result.output), { ok: false, error: 'invalid_request' });
  }
  assert.equal(await new DurableGapAuthority(folder).snapshot(), null);
});
test('missing, mismatched and symbolic-link owner SID are denied without path disclosure', async (t) => {
  const folder = await root(),
    sidFile = join(folder, 'owner.sid');
  assert.deepEqual(JSON.parse((await invoke(folder, sidFile, 'status')).output), {
    ok: false,
    error: 'unauthorized',
  });
  await writeFile(sidFile, 'S-1-5-21-2147483647-2147483647-2147483647-2147483647');
  const wrong = await invoke(folder, sidFile, 'status');
  assert.equal(wrong.code, 1);
  assert.ok(!wrong.output.includes(folder));
  const link = join(folder, 'linked.sid');
  try {
    await symlink(sidFile, link, 'file');
  } catch (error) {
    if (error.code !== 'EPERM') throw error;
    t.diagnostic('Symlink fixture denied by Windows EPERM; link-specific assertion not executed.');
    return;
  }
  assert.deepEqual(JSON.parse((await invoke(folder, link, 'status')).output), {
    ok: false,
    error: 'unauthorized',
  });
});
test('pinned matching SID reads disabled consent but never grants it', async () => {
  const folder = await root(),
    sidFile = join(folder, 'owner.sid');
  await writeFile(sidFile, await actualSid());
  const before = await invoke(folder, sidFile, 'status');
  assert.equal(before.code, 0);
  assert.deepEqual(JSON.parse(before.output), { ok: true, enabled: false, exclusions: 0 });
  assert.equal(await new DurableGapAuthority(folder).snapshot(), null);
  const epoch = await new DurableGapAuthority(folder).grant(); // isolated synthetic fixture only
  await new DurableGapAuthority(folder).exclude('abc');
  const active = await invoke(folder, sidFile, 'status');
  assert.equal(active.code, 0);
  assert.deepEqual(JSON.parse(active.output), { ok: true, enabled: true, exclusions: 1 });
  assert.ok(!active.output.includes(epoch));
  assert.ok(!active.output.includes(folder));
});
test('corrupt consent returns sanitized error and never repairs or grants', async () => {
  const folder = await root(),
    sidFile = join(folder, 'owner.sid');
  await writeFile(sidFile, await actualSid());
  await new DurableGapAuthority(folder).grant();
  await writeFile(join(folder, 'coverage-authority', 'consent.v1.json'), 'broken');
  const result = await invoke(folder, sidFile, 'status');
  assert.equal(result.code, 1);
  assert.deepEqual(JSON.parse(result.output), { ok: false, error: 'unavailable' });
});
