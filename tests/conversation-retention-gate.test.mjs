// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-ingest-gate (OpenAI / GPT-6; self-reported)
import assert from 'node:assert/strict';
import nodeTest from 'node:test';

// A Windows feature: permissions, DPAPI, named pipes and NT paths.
const test = process.platform === 'win32' ? nodeTest : nodeTest.skip;
import { mkdtemp, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LocalRecorderGate } from '../dist/conversation-retention-gate.js';

const meta = () => ({
  conversationId: 'conversation-gate-1',
  title: 'Gate Test',
  project: null,
  url: 'https://chatgpt.com/c/conversation-gate-1',
  attachments: [],
  observedAt: '2026-11-16T12:00:00.000Z',
});
const event = () => ({
  conversationId: 'conversation-gate-1',
  messageId: 'message-one',
  source: 'chatgpt-web',
  role: 'assistant',
  content: 'test',
  status: 'final',
  observedAt: '2026-11-16T12:00:00.000Z',
});
const root = () => mkdtemp(join(tmpdir(), 'mterm-gate-'));
test('disabled by default and unauthorized origin leave disk unchanged', async () => {
  const folder = await root();
  const gate = new LocalRecorderGate(folder, () => 1000);
  const session = gate.issueSession({ durationMs: 60000, now: 1000 });
  await assert.rejects(
    gate.submit({
      session,
      nonce: 'nonce-1',
      origin: 'https://chatgpt.com',
      envelope: meta(),
      observation: event(),
      now: 2000,
    }),
    /disabled/i,
  );
  gate.enable();
  await assert.rejects(
    gate.submit({
      session,
      nonce: 'nonce-2',
      origin: 'https://evil.example',
      envelope: meta(),
      observation: event(),
      now: 2000,
    }),
    /origin/i,
  );
  assert.deepEqual(await readdir(folder), []);
});
test('wrong token, expired session and repeated nonce fail closed', async () => {
  const folder = await root();
  let clock = 1000;
  const gate = new LocalRecorderGate(folder, () => clock);
  gate.enable();
  const token = gate.issueSession({ durationMs: 5000, now: 1000 });
  const input = {
    session: token,
    nonce: 'nonce-1',
    origin: 'https://chatgpt.com',
    envelope: meta(),
    observation: event(),
    now: 2000,
  };
  await assert.rejects(gate.submit({ ...input, session: '0'.repeat(token.length) }), /session/i);
  const one = await gate.submit(input);
  assert.equal(one.outcome, 'appended');
  await assert.rejects(gate.submit(input), /replay/i);
  clock = 7000;
  await assert.rejects(gate.submit({ ...input, nonce: 'nonce-3' }), /expired/i);
});
test('opt-out blocks one conversation, disable revokes existing session', async () => {
  const folder = await root();
  const gate = new LocalRecorderGate(folder, () => 1000);
  gate.enable();
  const session = gate.issueSession({ durationMs: 30000, now: 1000 });
  gate.optOut('conversation-gate-1');
  await assert.rejects(
    gate.submit({
      session,
      nonce: 'nonce-1',
      origin: 'https://chatgpt.com',
      envelope: meta(),
      observation: event(),
      now: 2000,
    }),
    /opted out/i,
  );
  gate.optIn('conversation-gate-1');
  const output = await gate.submit({
    session,
    nonce: 'nonce-2',
    origin: 'https://chatgpt.com',
    envelope: meta(),
    observation: event(),
    now: 2000,
  });
  assert.equal(output.outcome, 'appended');
  gate.disable();
  await assert.rejects(
    gate.submit({
      session,
      nonce: 'nonce-3',
      origin: 'https://chatgpt.com',
      envelope: meta(),
      observation: event(),
      now: 2000,
    }),
    /disabled|session/i,
  );
});
test('clock rollback revokes a recording session without writing files', async () => {
  const folder = await root();
  let now = 1000;
  const gate = new LocalRecorderGate(folder, () => now);
  gate.enable();
  const session = gate.issueSession({ durationMs: 60000 });
  assert.equal(gate.sessionActive, true);
  now = 2000;
  assert.equal(gate.sessionActive, true);
  now = 1500;
  assert.equal(gate.sessionActive, false);
  now = 2500;
  assert.equal(gate.sessionActive, false);
  await assert.rejects(
    gate.submit({
      session,
      nonce: 'clock-rollback',
      origin: 'https://chatgpt.com',
      envelope: meta(),
      observation: event(),
    }),
    /session|expired/i,
  );
  assert.deepEqual(await readdir(folder), []);
});

test('invalid clock readings deny session issuance and permanently revoke active capture', async () => {
  for (const invalid of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    const folder = await root();
    let now = invalid;
    const gate = new LocalRecorderGate(folder, () => now);
    gate.enable();
    assert.throws(() => gate.issueSession({ durationMs: 60000 }), /clock/i);
    now = 1000;
    const session = gate.issueSession({ durationMs: 60000 });
    assert.equal(gate.sessionActive, true);
    now = invalid;
    assert.equal(gate.sessionActive, false);
    now = 2000;
    assert.equal(gate.sessionActive, false);
    await assert.rejects(
      gate.submit({
        session,
        nonce: 'clock-invalid',
        origin: 'https://chatgpt.com',
        envelope: meta(),
        observation: event(),
      }),
      /session|expired/i,
    );
    assert.deepEqual(await readdir(folder), []);
  }
});

test('invalid nonces never create an archive', async () => {
  const folder = await root();
  const gate = new LocalRecorderGate(folder, () => 1000);
  gate.enable();
  const session = gate.issueSession({ durationMs: 30000, now: 1000 });
  await assert.rejects(
    gate.submit({
      session,
      nonce: '../bad',
      origin: 'https://chatgpt.com',
      envelope: meta(),
      observation: event(),
      now: 2000,
    }),
    /nonce/i,
  );
  assert.deepEqual(await readdir(folder), []);
});
