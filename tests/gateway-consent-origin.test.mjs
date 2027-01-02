import test from 'node:test';
import assert from 'node:assert/strict';
import { html } from '../gateway/security.mjs';

// A browser sends `Origin: null` with a form post from a no-referrer page, so Approve was always refused.
test('gateway pages let the browser name its origin on their own forms, and no one else', () => {
  const page = html('<p></p>', 'nonce', 200, 'http://127.0.0.1:1234');
  assert.equal(page.headers.get('referrer-policy'), 'same-origin');
});
