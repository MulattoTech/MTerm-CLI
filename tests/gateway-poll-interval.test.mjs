// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import { pollIntervalMs } from '../gateway/app.mjs';
import { JOB_TIMEOUT_MS } from '../dist/remote/protocol.js';

test('result polling is fast for the first ten checks, then every half second', () => {
  for (let poll = 1; poll <= 10; poll += 1) assert.equal(pollIntervalMs(poll), 120);
  assert.equal(pollIntervalMs(11), 500);
  assert.equal(pollIntervalMs(1000), 500);
});

test('a request that runs to its deadline stays within 50 result checks', () => {
  let waited = 0;
  let checks = 1;
  while (waited <= JOB_TIMEOUT_MS + 1000) {
    waited += pollIntervalMs(checks);
    checks += 1;
  }
  assert.ok(checks - 1 <= 50, `${checks - 1} checks`);
});
