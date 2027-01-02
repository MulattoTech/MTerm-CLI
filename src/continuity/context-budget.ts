// SPDX-License-Identifier: MIT
// Review-only arithmetic over explicitly supplied observations. No provider calls or admission.
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const REV = /^[0-9a-f]{40}$/;
const HASH = /^[0-9a-f]{64}$/;
const UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const SCOPE = ['accountId', 'modelId', 'sourceId', 'sourceRevision'] as const;
type Basis = 'measured' | 'estimated' | 'unknown';
type Count = { count: number | null; basis: Basis };
export interface ContextBudgetReview {
  basis: Basis;
  freshness: 'current_observation' | 'stale';
  status: 'within_reported_limit' | 'at_reported_limit' | 'over_reported_limit' | 'unknown';
  totalTokens: number | null;
  /** Supplied provenance of the historical input-plus-reserve total, independent of the window. */
  totalBasis: Basis;
  remainingTokens: number | null;
  manualReviewRequired: true;
}
function invalid(): never {
  throw new Error('INVALID_CONTEXT_BUDGET');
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
function integer(v: unknown, max: number): number {
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 0 || v > max) return invalid();
  return v;
}
function count(v: unknown, positive = false): Count {
  const d = fields(v, ['count', 'basis']);
  if (d.basis === 'unknown') {
    if (d.count !== null) return invalid();
    return { count: null, basis: 'unknown' };
  }
  if (d.basis !== 'measured' && d.basis !== 'estimated') return invalid();
  const n = integer(d.count, 1_000_000_000);
  if (positive && n === 0) return invalid();
  return { count: n, basis: d.basis };
}
/**
 * Caller independently admits the observations and exact model/account/source
 * identities. "Measured" and "estimated" are supplied provenance labels, not
 * proof of provider truth. The result is historical arithmetic and is never
 * an authorization, quota, billing, routing, or dispatch decision. No rounding:
 * all supplied values are nonnegative safe integers; unknowns remain null.
 */
export function reviewContextBudget(observation: unknown, expected: unknown): ContextBudgetReview {
  const d = fields(observation, [
    'schemaVersion',
    ...SCOPE,
    'observedAt',
    'window',
    'input',
    'reserved',
    'evidenceSha256',
  ]);
  const e = fields(expected, [...SCOPE, 'asOf', 'maxAgeMs']);
  if (d.schemaVersion !== 1) return invalid();
  for (const key of SCOPE) {
    const n = key === 'sourceRevision' ? 40 : 36;
    const pattern = key === 'sourceRevision' ? REV : ID;
    if (pin(d[key], n, pattern) !== pin(e[key], n, pattern)) throw new Error('CONTEXT_BUDGET_SCOPE_MISMATCH');
  }
  pin(d.evidenceSha256, 64, HASH);
  const observedAt = stamp(d.observedAt),
    asOf = stamp(e.asOf);
  const maxAge = integer(e.maxAgeMs, 86_400_000);
  if (observedAt > asOf) return invalid();
  const window = count(d.window, true),
    input = count(d.input),
    reserved = count(d.reserved);
  const stale = asOf - observedAt > maxAge;
  const total = input.count === null || reserved.count === null ? null : input.count + reserved.count;
  const totalBasis: Basis =
    total === null
      ? 'unknown'
      : input.basis === 'estimated' || reserved.basis === 'estimated'
        ? 'estimated'
        : 'measured';
  const remaining = stale || window.count === null || total === null ? null : window.count - total;
  const basis =
    remaining === null
      ? 'unknown'
      : [window, input, reserved].some((x) => x.basis === 'estimated')
        ? 'estimated'
        : 'measured';
  return {
    basis,
    freshness: stale ? 'stale' : 'current_observation',
    status:
      remaining === null
        ? 'unknown'
        : remaining === 0
          ? 'at_reported_limit'
          : remaining < 0
            ? 'over_reported_limit'
            : 'within_reported_limit',
    totalTokens: total,
    totalBasis,
    remainingTokens: remaining,
    manualReviewRequired: true,
  };
}
