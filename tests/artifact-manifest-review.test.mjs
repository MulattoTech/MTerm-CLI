// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { reviewArtifactManifest } from '../scripts/artifact-manifest-review.mjs';

const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const item = (path, text = 'synthetic') => ({ path, sha256: sha(text) });
const a = item('candidate/fixture.txt'),
  b = item('checkpoint.json');
const bytes = (values) => Buffer.from(JSON.stringify(values));
const observed = (values) => values.map((x) => ({ ...x, byteLength: 9 }));
const review = (values = [a, b], entries = observed(values)) => {
  const raw = bytes(values);
  return reviewArtifactManifest(raw, sha(raw), entries);
};
test('exact manifest and supplied entry observations match without authorizing import', () => {
  const r = review();
  assert.deepEqual(r, {
    status: 'matching_observations',
    expectedEntries: 2,
    observedEntries: 2,
    matchedEntries: 2,
    missingEntries: 0,
    unexpectedEntries: 0,
    mismatchedEntries: 0,
    totalObservedBytes: 18,
    manualReviewRequired: true,
    accepted: false,
  });
});
test('missing, unexpected and mismatched observations remain distinct', () => {
  const r = review(
    [a, b],
    [
      { ...a, sha256: 'f'.repeat(64), byteLength: 9 },
      { ...item('other.txt'), byteLength: 9 },
    ],
  );
  assert.equal(r.status, 'inconsistent_observations');
  assert.equal(r.missingEntries, 1);
  assert.equal(r.unexpectedEntries, 1);
  assert.equal(r.mismatchedEntries, 1);
  assert.equal(r.accepted, false);
});
test('valid case-distinct names across observations do not silently match', () => {
  const r = review([a], [{ ...a, path: 'candidate/FIXTURE.txt', byteLength: 9 }]);
  assert.equal(r.status, 'inconsistent_observations');
  assert.equal(r.missingEntries, 1);
  assert.equal(r.unexpectedEntries, 1);
});
test('duplicate names and case-folded collisions are refused within either list', () => {
  for (const list of [
    [a, a],
    [a, { ...a, path: 'candidate/FIXTURE.txt' }],
  ])
    assert.throws(() => review(list), /ARTIFACT_MANIFEST/);
  assert.throws(
    () => review([a], [...observed([a]), ...observed([{ ...a, path: 'CANDIDATE/fixture.txt' }])]),
    /ARTIFACT_MANIFEST/,
  );
});
test('file ancestor conflicts and reserved manifest identity fail closed', () => {
  assert.throws(() => review([a, item('candidate')]), /ARTIFACT_MANIFEST/);
  assert.throws(() => review([item('SHA256_MANIFEST.json')]), /ARTIFACT_MANIFEST/);
  assert.throws(() => review([a], [...observed([a]), ...observed([item('candidate')])]), /ARTIFACT_MANIFEST/);
});
test('only bounded conservative archive labels are admitted for comparison', () => {
  for (const path of [
    '../a',
    'candidate/../a',
    '/a',
    'C:/a',
    'a\\b',
    'a//b',
    'a/',
    'a/.',
    'a/.ssh/fixture',
    'a/CON.txt',
    'a/NUL',
    'a/x.',
    'a/with space',
    'a/\u00e9',
    'a/' + 'x'.repeat(121),
    'a\n',
  ]) {
    assert.throws(() => review([item(path)]), /ARTIFACT_MANIFEST/);
  }
});
test('manifest exact byte pin, strict schema and duplicate JSON fields', () => {
  const raw = bytes([a]);
  assert.throws(() => reviewArtifactManifest(raw, '0'.repeat(64), observed([a])), /INTEGRITY/);
  const invalid = Buffer.from(
    '[{"path":"checkpoint.json","path":"checkpoint.json","sha256":"' + b.sha256 + '"}]',
  );
  assert.throws(() => reviewArtifactManifest(invalid, sha(invalid), observed([b])), /ARTIFACT_MANIFEST/);
  for (const list of [[{ ...a, command: 'synthetic' }], [{ ...a, sha256: 'bad' }], [], [a, null]])
    assert.throws(() => review(list), /ARTIFACT_MANIFEST/);
});
test('manifest whitespace and uppercase digests preserve exact byte pin', () => {
  const raw = Buffer.from(
    JSON.stringify([{ ...a, sha256: a.sha256.toUpperCase() }], null, 2).replace(/\n/g, '\r\n'),
  );
  assert.equal(reviewArtifactManifest(raw, sha(raw), observed([a])).status, 'matching_observations');
});
test('bounds apply to counts, manifest bytes, per-entry and total uncompressed sizes', () => {
  const many = Array.from({ length: 513 }, (_, i) => item('fixture-' + i));
  assert.throws(() => review(many), /ARTIFACT_MANIFEST/);
  const huge = Buffer.alloc(262145);
  assert.throws(() => reviewArtifactManifest(huge, sha(huge), []), /ARTIFACT_MANIFEST/);
  for (const n of [-1, 0.1, 2097153])
    assert.throws(() => review([a], [{ ...a, byteLength: n }]), /ARTIFACT_MANIFEST/);
  const nine = Array.from({ length: 9 }, (_, i) => item('fixture-' + i));
  assert.throws(
    () =>
      review(
        nine,
        nine.map((x) => ({ ...x, byteLength: 2097152 })),
      ),
    /ARTIFACT_MANIFEST/,
  );
});
test('untrusted observations reject accessors and extra fields without evaluating them', () => {
  let called = false;
  const entry = { ...a, byteLength: 9 };
  Object.defineProperty(entry, 'byteLength', {
    enumerable: true,
    get() {
      called = true;
      return 9;
    },
  });
  assert.throws(() => review([a], [entry]), /ARTIFACT_MANIFEST/);
  assert.equal(called, false);
  assert.throws(() => review([a], [{ ...a, byteLength: 9, content: 'synthetic' }]), /ARTIFACT_MANIFEST/);
  assert.throws(() => review([a], new Array(1)), /ARTIFACT_MANIFEST/);
});
test('empty observed entries are distinct from an empty expected manifest', () => {
  assert.equal(review([a], []).missingEntries, 1);
  assert.equal(review([a], [{ ...a, byteLength: 0 }]).totalObservedBytes, 0);
});
