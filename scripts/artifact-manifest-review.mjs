// SPDX-License-Identifier: MIT
// Offline consistency review. No archive extraction, filesystem access or import authority.
import { createHash } from 'node:crypto';
const MAX_ENTRIES = 512,
  MAX_MANIFEST = 262144,
  MAX_ENTRY = 2097152,
  MAX_TOTAL = 16777216;
const HASH = /^[0-9a-fA-F]{64}$/;
const invalid = () => {
  throw new Error('INVALID_ARTIFACT_MANIFEST');
};
function hash(value) {
  if (typeof value !== 'string' || value.length !== 64 || !HASH.test(value)) invalid();
  return value.toLowerCase();
}
function label(value) {
  if (
    typeof value !== 'string' ||
    value.length < 1 ||
    value.length > 240 ||
    value === 'SHA256_MANIFEST.json' ||
    value.toLowerCase() === 'sha256_manifest.json'
  )
    invalid();
  const parts = value.split('/');
  for (const p of parts) {
    if (
      p.length > 120 ||
      !/^[A-Za-z0-9_-][A-Za-z0-9_.-]*$/.test(p) ||
      /[.]$/.test(p) ||
      /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(p) ||
      /[\r\n]/.test(p)
    )
      invalid();
  }
  return value;
}
function entries(value) {
  if (
    !Array.isArray(value) ||
    value.length > MAX_ENTRIES ||
    Reflect.ownKeys(value).length !== value.length + 1
  )
    invalid();
  const result = [];
  for (let i = 0; i < value.length; i++) {
    const d = Object.getOwnPropertyDescriptor(value, String(i));
    if (!d || !d.enumerable || !('value' in d)) invalid();
    result.push(d.value);
  }
  return result;
}
function fields(value, keys) {
  if (
    value === null ||
    typeof value !== 'object' ||
    (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)
  )
    invalid();
  const own = Reflect.ownKeys(value);
  if (own.length !== keys.length || own.some((k) => typeof k !== 'string' || !keys.includes(k))) invalid();
  const out = Object.create(null);
  for (const k of keys) {
    const d = Object.getOwnPropertyDescriptor(value, k);
    if (!d || !d.enumerable || !('value' in d)) invalid();
    out[k] = d.value;
  }
  return out;
}
function mapRows(rows) {
  const map = new Map(),
    folded = new Set();
  for (const row of rows) {
    const key = row.path.toLowerCase();
    if (folded.has(key)) invalid();
    folded.add(key);
    map.set(row.path, row);
  }
  for (const key of folded) {
    const parts = key.split('/');
    for (let i = 1; i < parts.length; i++) if (folded.has(parts.slice(0, i).join('/'))) invalid();
  }
  return map;
}
/**
 * Strict existing handoff manifest grammar: an array of path/sha256 records
 * in that key order, with ordinary JSON whitespace and literal ASCII strings.
 * No arbitrary JSON escapes, extra or duplicate fields, or nested values.
 * Entry sizes and digests are supplied by an independently admitted observer;
 * this function does not read or hash any archive member, authenticate provenance,
 * prove archive safety, grant permissions, or authorize extraction.
 */
export function reviewArtifactManifest(manifestBytes, expectedSha256, observations) {
  if (
    !(manifestBytes instanceof Uint8Array) ||
    manifestBytes.byteLength < 1 ||
    manifestBytes.byteLength > MAX_MANIFEST
  )
    invalid();
  const raw = Buffer.from(manifestBytes);
  if (createHash('sha256').update(raw).digest('hex') !== hash(expectedSha256))
    throw new Error('ARTIFACT_MANIFEST_INTEGRITY_MISMATCH');
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(raw);
  } catch {
    invalid();
  }
  const ws = '[ \\t\\r\\n]*';
  const entry =
    '\\{' +
    ws +
    '"path"' +
    ws +
    ':' +
    ws +
    '"[A-Za-z0-9_.\\/-]{1,240}"' +
    ws +
    ',' +
    ws +
    '"sha256"' +
    ws +
    ':' +
    ws +
    '"[0-9a-fA-F]{64}"' +
    ws +
    '\\}';
  const grammar = new RegExp(
    '^' + ws + '\\[' + ws + entry + '(?:' + ws + ',' + ws + entry + '){0,511}' + ws + '\\]' + ws + '$',
  );
  if (grammar.exec(text)?.[0] !== text) invalid();
  const expected = mapRows(
    entries(JSON.parse(text)).map((x) => {
      const d = fields(x, ['path', 'sha256']);
      return { path: label(d.path), sha256: hash(d.sha256) };
    }),
  );
  let totalObservedBytes = 0;
  const actual = mapRows(
    entries(observations).map((x) => {
      const d = fields(x, ['path', 'sha256', 'byteLength']);
      if (!Number.isSafeInteger(d.byteLength) || d.byteLength < 0 || d.byteLength > MAX_ENTRY) invalid();
      totalObservedBytes += d.byteLength;
      if (totalObservedBytes > MAX_TOTAL) invalid();
      return { path: label(d.path), sha256: hash(d.sha256) };
    }),
  );
  let matchedEntries = 0,
    missingEntries = 0,
    unexpectedEntries = 0,
    mismatchedEntries = 0;
  for (const [key, row] of expected) {
    const got = actual.get(key);
    if (!got) missingEntries++;
    else if (got.sha256 !== row.sha256) mismatchedEntries++;
    else matchedEntries++;
  }
  for (const key of actual.keys()) if (!expected.has(key)) unexpectedEntries++;
  return {
    status:
      missingEntries || unexpectedEntries || mismatchedEntries
        ? 'inconsistent_observations'
        : 'matching_observations',
    expectedEntries: expected.size,
    observedEntries: actual.size,
    matchedEntries,
    missingEntries,
    unexpectedEntries,
    mismatchedEntries,
    totalObservedBytes,
    manualReviewRequired: true,
    accepted: false,
  };
}
