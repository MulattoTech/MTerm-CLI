// SPDX-License-Identifier: MIT
// Review-only inventory of explicitly supplied document metadata, no filesystem I/O.
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const SHA = /^[0-9a-f]{64}$/;
const REV = /^[0-9a-f]{40}$/;
const UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const SCOPE = ['ownerId', 'projectId', 'clientId', 'workspaceId', 'sourceRevision'] as const;
type Status = 'present' | 'missing_observed' | 'unavailable' | 'not_observed';
type DocumentObservation = { directory: string[]; status: Status; sha256: string | null };
function invalid(): never {
  throw new Error('INVALID_INSTRUCTION_INVENTORY');
}
function fields(input: unknown, keys: readonly string[]): Record<string, unknown> {
  if (
    input === null ||
    typeof input !== 'object' ||
    (Object.getPrototypeOf(input) !== Object.prototype && Object.getPrototypeOf(input) !== null)
  )
    return invalid();
  const own = Reflect.ownKeys(input);
  if (own.length !== keys.length || own.some((k) => typeof k !== 'string' || !keys.includes(k)))
    return invalid();
  const result: Record<string, unknown> = Object.create(null);
  for (const key of keys) {
    const d = Object.getOwnPropertyDescriptor(input, key);
    if (!d || !d.enumerable || !('value' in d)) return invalid();
    result[key] = d.value;
  }
  return result;
}
function pin(v: unknown, n: number, p: RegExp): string {
  if (typeof v !== 'string' || v.length !== n || !p.test(v)) return invalid();
  return v;
}
function stamp(v: unknown): number {
  const s = pin(v, 24, UTC);
  const d = new Date(s);
  if (!Number.isFinite(d.getTime()) || d.toISOString() !== s) return invalid();
  return d.getTime();
}
function list(value: unknown, max: number): unknown[] {
  if (!Array.isArray(value) || value.length > max || Reflect.ownKeys(value).length !== value.length + 1)
    return invalid();
  const result: unknown[] = [];
  for (let i = 0; i < value.length; i++) {
    const d = Object.getOwnPropertyDescriptor(value, String(i));
    if (!d || !d.enumerable || !('value' in d)) return invalid();
    result.push(d.value);
  }
  return result;
}
// These are display labels for already admitted observations, NOT path admission.
function labels(value: unknown): string[] {
  return list(value, 16).map((v) => {
    if (
      typeof v !== 'string' ||
      !/^(?:[A-Za-z0-9_-]|[A-Za-z0-9_-][A-Za-z0-9_.-]{0,62}[A-Za-z0-9_-])$/.test(v) ||
      /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(v)
    )
      return invalid();
    return v;
  });
}
/**
 * Returns a root-to-leaf display of historical AGENTS.md metadata observations.
 * Caller independently admits each document, repository scope and its provenance.
 * No file access, discovery, symlink handling, instruction text, precedence
 * enforcement, automatic action, or authority is provided. An omitted level
 * remains unknown; root-to-leaf order is only for human inspection.
 */
export function reviewInstructionInventory(observation: unknown, expected: unknown) {
  const d = fields(observation, ['schemaVersion', ...SCOPE, 'observedAt', 'targetDirectory', 'documents']);
  const e = fields(expected, [...SCOPE, 'asOf', 'maxAgeMs']);
  if (d.schemaVersion !== 1) return invalid();
  for (const k of SCOPE) {
    const n = k === 'sourceRevision' ? 40 : 36,
      p = k === 'sourceRevision' ? REV : ID;
    if (pin(d[k], n, p) !== pin(e[k], n, p)) throw new Error('INSTRUCTION_INVENTORY_SCOPE_MISMATCH');
  }
  const at = stamp(d.observedAt),
    asOf = stamp(e.asOf);
  if (
    at > asOf ||
    typeof e.maxAgeMs !== 'number' ||
    !Number.isSafeInteger(e.maxAgeMs) ||
    e.maxAgeMs < 0 ||
    e.maxAgeMs > 86_400_000
  )
    return invalid();
  const target = labels(d.targetDirectory);
  const byDepth = new Map<number, DocumentObservation>();
  for (const item of list(d.documents, 17)) {
    const entry = fields(item, ['directory', 'status', 'sha256']);
    const directory = labels(entry.directory);
    if (
      directory.length > target.length ||
      directory.some((s, i) => s !== target[i]) ||
      byDepth.has(directory.length)
    )
      return invalid();
    if (entry.status !== 'present' && entry.status !== 'missing_observed' && entry.status !== 'unavailable')
      return invalid();
    const sha256 =
      entry.status === 'present' ? pin(entry.sha256, 64, SHA) : entry.sha256 === null ? null : invalid();
    byDepth.set(directory.length, { directory, status: entry.status, sha256 });
  }
  const documents: DocumentObservation[] = Array.from(
    { length: target.length + 1 },
    (_, i) => byDepth.get(i) ?? { directory: target.slice(0, i), status: 'not_observed', sha256: null },
  );
  return {
    coverage: 'supplied_observations_only' as const,
    manualReviewRequired: true as const,
    freshness: asOf - at > e.maxAgeMs ? ('stale' as const) : ('current_observation' as const),
    documents,
  };
}
