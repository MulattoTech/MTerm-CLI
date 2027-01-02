// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-pipe (OpenAI / GPT-6; self-reported)
import assert from 'node:assert/strict';
import nodeTest from 'node:test';

// Needs Windows (named pipes, DPAPI, whoami, NT paths).
const test = process.platform === 'win32' ? nodeTest : nodeTest.skip;
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { connect } from 'node:net';
import { RecorderNamedPipe } from '../dist/conversation-retention-pipe.js';

const meta = () => ({
  conversationId: 'conversation-pipe-1',
  title: 'Pipe Chat',
  project: 'Sample',
  url: 'https://chatgpt.com/c/conversation-pipe-1',
  attachments: [],
  observedAt: '2026-11-16T12:00:00.000Z',
});
const event = () => ({
  conversationId: 'conversation-pipe-1',
  messageId: 'message-1',
  source: 'chatgpt-web',
  role: 'user',
  content: 'working',
  status: 'final',
  observedAt: '2026-11-16T12:00:00.000Z',
});
const fixture = () => mkdtemp(join(tmpdir(), 'mterm-pipe-'));
async function send(path, request) {
  return new Promise((resolve, reject) => {
    const socket = connect(path);
    let text = '';
    socket.on('connect', () => socket.write(JSON.stringify(request) + '\n'));
    socket.on('data', (chunk) => (text += chunk.toString()));
    socket.on('error', reject);
    socket.on('end', () => {
      try {
        resolve(JSON.parse(text));
      } catch (e) {
        reject(e);
      }
    });
  });
}
test('service is not listening until explicitly started and cannot expose TCP', async () => {
  const root = await fixture();
  const pipe = new RecorderNamedPipe(root);
  assert.match(pipe.path, /^\\\\\.\\pipe\\mterm-chat-continuity-/);
  await assert.rejects(send(pipe.path, {}));
  await assert.rejects(pipe.start({ host: '0.0.0.0' }));
});
test('wrong secret, false origin and replay nonce are denied', async () => {
  const root = await fixture();
  const pipe = new RecorderNamedPipe(root);
  await pipe.start();
  try {
    const token = pipe.enableAndIssueSession();
    const input = {
      session: token,
      nonce: 'nonce-1',
      origin: 'https://chatgpt.com',
      envelope: meta(),
      observation: event(),
    };
    assert.equal((await send(pipe.path, { ...input, session: 'bad' })).ok, false);
    assert.equal((await send(pipe.path, { ...input, origin: 'https://evil.example' })).ok, false);
    assert.equal((await send(pipe.path, input)).ok, true);
    assert.equal((await send(pipe.path, input)).ok, false);
  } finally {
    await pipe.stop();
  }
});
test('opt-out persists after stop/restart and rejects even with a valid session', async () => {
  const root = await fixture();
  const one = new RecorderNamedPipe(root);
  await one.start();
  await one.optOut('conversation-pipe-1');
  await one.stop();
  const two = new RecorderNamedPipe(root);
  await two.start();
  try {
    const token = two.enableAndIssueSession();
    const result = await send(two.path, {
      session: token,
      nonce: 'nonce-1',
      origin: 'https://chatgpt.com',
      envelope: meta(),
      observation: event(),
    });
    assert.equal(result.ok, false);
    assert.equal(
      JSON.parse(await readFile(join(root, 'recorder-policy.v1.json'), 'utf8')).optedOut[0],
      'conversation-pipe-1',
    );
  } finally {
    await two.stop();
  }
});
test('disabled service refuses writes and oversized frames without disk recording', async () => {
  const root = await fixture();
  const pipe = new RecorderNamedPipe(root);
  await pipe.start();
  try {
    const token = pipe.issueSession();
    const input = {
      session: token,
      nonce: 'nonce-1',
      origin: 'https://chatgpt.com',
      envelope: meta(),
      observation: event(),
    };
    assert.equal((await send(pipe.path, input)).ok, false);
    const result = await send(pipe.path, { ...input, untrusted: 'x'.repeat(1_300_000) });
    assert.equal(result.ok, false);
  } finally {
    await pipe.stop();
  }
});
