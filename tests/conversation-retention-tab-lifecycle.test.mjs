// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-tab-lifecycle (OpenAI / GPT-6; self-reported)
import nodeTest from 'node:test';

// A Windows feature: permissions, DPAPI, named pipes and NT paths.
const test = process.platform === 'win32' ? nodeTest : nodeTest.skip;
import assert from 'node:assert/strict';
import { SyntheticTabLifecycle } from '../dist/conversation-retention-tab-lifecycle.js';

const at = '2026-11-16T18:30:00.000Z';
const url = (id) => `https://chatgpt.com/c/${id}`;
const dom = (id) => ({
  url: url(id),
  conversationId: id,
  title: 'Synthetic',
  project: null,
  observedAt: at,
  nodes: [
    { tag: 'article', stableId: 'message-1', role: 'assistant', text: id, streaming: false, hidden: false },
  ],
});

test('disabled default prevents DOM reads and produces no speculative gaps', () => {
  const tabs = new SyntheticTabLifecycle();
  const v = tabs.navigate('tab1', url('alpha'), at);
  let reads = 0;
  assert.equal(
    tabs.poll(
      'tab1',
      v,
      () => {
        reads++;
        return dom('alpha');
      },
      at,
    ).outcome,
    'disabled',
  );
  assert.equal(reads, 0);
  assert.deepEqual(tabs.coverageGaps(), []);
});

test('navigation isolates conversation identities and rejects stale callbacks', () => {
  const tabs = new SyntheticTabLifecycle();
  tabs.enable();
  const first = tabs.navigate('tab1', url('alpha'), at);
  assert.equal(tabs.poll('tab1', first, () => dom('alpha'), at).appended[0].conversationId, 'alpha');
  const second = tabs.navigate('tab1', url('beta'), at);
  assert.equal(
    tabs.poll(
      'tab1',
      first,
      () => {
        throw new Error('should not read');
      },
      at,
    ).outcome,
    'stale',
  );
  const observation = tabs.poll('tab1', second, () => dom('beta'), at).appended;
  assert.equal(observation.length, 1);
  assert.equal(observation[0].conversationId, 'beta');
  assert.deepEqual(
    tabs.coverageGaps().map((x) => x.reason),
    ['navigation'],
  );
});

test('navigation during reader is rejected without an invented message', () => {
  const tabs = new SyntheticTabLifecycle();
  tabs.enable();
  const version = tabs.navigate('tab1', url('alpha'), at);
  const result = tabs.poll(
    'tab1',
    version,
    () => {
      tabs.navigate('tab1', url('beta'), at);
      return dom('alpha');
    },
    at,
  );
  assert.equal(result.outcome, 'stale');
  assert.equal(result.appended.length, 0);
  assert.deepEqual(
    tabs.coverageGaps().map((x) => x.reason),
    ['navigation'],
  );
});

test('unknown URL, not-visible, invalid ID and tab close produce explicit gaps', () => {
  const tabs = new SyntheticTabLifecycle();
  tabs.enable();
  const version = tabs.navigate('tab1', 'https://chatgpt.com/', at);
  assert.equal(
    tabs.poll(
      'tab1',
      version,
      () => {
        throw new Error('not read');
      },
      at,
    ).outcome,
    'unavailable',
  );
  const v2 = tabs.navigate('tab1', url('alpha'), at);
  tabs.notVisible('tab1', at);
  const invalid = dom('alpha');
  invalid.nodes[0].stableId = undefined;
  assert.equal(tabs.poll('tab1', v2, () => invalid, at).outcome, 'unavailable');
  tabs.close('tab1', at);
  assert.deepEqual(
    tabs.coverageGaps().map((x) => x.reason),
    ['identity_unavailable', 'not_visible', 'invalid_snapshot', 'tab_closed'],
  );
});

test('opt-out suppresses reads and disable clears only gap tracking', () => {
  const tabs = new SyntheticTabLifecycle();
  tabs.enable();
  const v = tabs.navigate('tab1', url('alpha'), at);
  tabs.excludeConversation('alpha');
  let reads = 0;
  assert.equal(
    tabs.poll(
      'tab1',
      v,
      () => {
        reads++;
        return dom('alpha');
      },
      at,
    ).outcome,
    'excluded',
  );
  assert.equal(reads, 0);
  tabs.allowConversation('alpha');
  assert.equal(tabs.poll('tab1', v, () => dom('alpha'), at).appended.length, 1);
  tabs.notVisible('tab1', at);
  tabs.disable();
  assert.equal(tabs.coverageGaps().length, 0);
  assert.equal(
    tabs.poll(
      'tab1',
      v,
      () => {
        reads++;
        return dom('alpha');
      },
      at,
    ).outcome,
    'disabled',
  );
  assert.equal(reads, 0);
});
