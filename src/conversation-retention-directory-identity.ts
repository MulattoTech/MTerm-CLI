// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-directory-identity (OpenAI / GPT-6; self-reported)
import { createHash } from 'node:crypto';
import { lstat } from 'node:fs/promises';
import { isAbsolute, resolve } from 'node:path';

export type DirectoryIdentityObservation =
  { available: true; fingerprint: string } | { available: false; reason: 'unavailable' };

const DENIED: DirectoryIdentityObservation = { available: false, reason: 'unavailable' };

/**
 * Read-only pathname-based identity sample. The hash conceals raw dev/inode
 * values in ordinary reports but is NOT a cryptographic attestation or
 * handle-anchored identity proof.
 */
export async function observeDirectoryIdentity(path: string): Promise<DirectoryIdentityObservation> {
  if (typeof path !== 'string' || !path.trim() || !isAbsolute(path))
    throw new TypeError('An absolute local path is required.');
  if (process.platform !== 'win32') return DENIED;
  try {
    const stats = await lstat(resolve(path), { bigint: true });
    if (!stats.isDirectory() || stats.isSymbolicLink() || stats.ino <= 0n || stats.dev <= 0n) return DENIED;
    return {
      available: true,
      fingerprint: createHash('sha256')
        .update(JSON.stringify(['directory-identity-v1', stats.dev.toString(), stats.ino.toString()]))
        .digest('hex'),
    };
  } catch {
    return DENIED;
  }
}

export function compareDirectoryIdentity(
  before: unknown,
  after: unknown,
): { stable: boolean; reason: 'same_observation' | 'changed_observation' | 'unavailable' } {
  const valid = (value: unknown): value is { available: true; fingerprint: string } =>
    !!value &&
    typeof value === 'object' &&
    (value as { available?: unknown }).available === true &&
    typeof (value as { fingerprint?: unknown }).fingerprint === 'string' &&
    /^[0-9a-f]{64}$/.test((value as { fingerprint: string }).fingerprint) &&
    Object.keys(value).sort().join(',') === 'available,fingerprint';
  if (!valid(before) || !valid(after)) return { stable: false, reason: 'unavailable' };
  return before.fingerprint === after.fingerprint
    ? { stable: true, reason: 'same_observation' }
    : { stable: false, reason: 'changed_observation' };
}
