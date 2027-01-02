// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-stdio (OpenAI / GPT-6; self-reported)
import assert from 'node:assert/strict';
import nodeTest from 'node:test';

// A Windows feature: permissions, DPAPI, named pipes and NT paths.
const test = process.platform === 'win32' ? nodeTest : nodeTest.skip;
import { randomBytes } from 'node:crypto';
import { PassThrough } from 'node:stream';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { NativeHostSession } from '../dist/conversation-retention-native-host.js';
import { runNativeHostIO } from '../dist/conversation-retention-stdio.js';
import { encodeNativeMessage, NativeMessageDecoder } from '../dist/conversation-retention-native-protocol.js';

const extensionId = 'abcdefghijklmnopabcdefghijklmnop';
const options = () => ({ localRoot: 'C:\\temp\\mterm-test-only', secret: randomBytes(32), extensionId });
test('stdio runner emits framed challenge then closes cleanly on EOF', async () => {
  const input = new PassThrough(),
    output = new PassThrough(),
    host = new NativeHostSession(options());
  const frames = [];
  output.on('data', (x) => frames.push(x));
  const work = runNativeHostIO(input, output, host, { idleTimeoutMs: 3000 });
  input.write(encodeNativeMessage({ type: 'hello' }));
  input.end();
  const result = await work;
  assert.equal(result.reason, 'eof');
  const decoder = new NativeMessageDecoder();
  const values = frames.flatMap((f) => decoder.push(f));
  decoder.finish();
  assert.equal(values[0].type, 'challenge');
});
test('silent client times out with no unframed stdout', async () => {
  const input = new PassThrough(),
    output = new PassThrough(),
    host = new NativeHostSession(options());
  const frames = [];
  output.on('data', (x) => frames.push(x));
  const result = await runNativeHostIO(input, output, host, { idleTimeoutMs: 25 });
  assert.equal(result.reason, 'startup_timeout');
  assert.equal(frames.length, 0);
});
test('malformed bytes terminate without disclosing payload to stdout', async () => {
  const input = new PassThrough(),
    output = new PassThrough(),
    host = new NativeHostSession(options());
  const frames = [];
  output.on('data', (x) => frames.push(x));
  const work = runNativeHostIO(input, output, host, { idleTimeoutMs: 3000 });
  input.end(Buffer.from([255, 255, 255, 255]));
  const result = await work;
  assert.equal(result.reason, 'protocol_error');
  assert.equal(frames.length, 0);
});
test('synthetic spawned Node host exits after handshake and EOF', async () => {
  const moduleUrl = new URL('../dist/conversation-retention-stdio.js', import.meta.url).href;
  const hostUrl = new URL('../dist/conversation-retention-native-host.js', import.meta.url).href;
  const childCode = `const {runNativeHostIO}=await import(process.argv[1]); const {NativeHostSession}=await import(process.argv[2]); await runNativeHostIO(process.stdin,process.stdout,new NativeHostSession({localRoot:process.cwd(),secret:Buffer.alloc(32,7),extensionId:'${extensionId}'}),{idleTimeoutMs:3000});`;
  const child = spawn(process.execPath, ['--input-type=module', '-e', childCode, moduleUrl, hostUrl], {
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const chunks = [];
  child.stdout.on('data', (x) => chunks.push(x));
  let stderr = '';
  child.stderr.on('data', (x) => (stderr += x.toString()));
  child.stdin.end(encodeNativeMessage({ type: 'hello' }));
  const [exitCode] = await once(child, 'exit');
  assert.equal(exitCode, 0);
  assert.equal(stderr, '');
  const decoder = new NativeMessageDecoder();
  const values = chunks.flatMap((f) => decoder.push(f));
  decoder.finish();
  assert.equal(values[0].type, 'challenge');
});
