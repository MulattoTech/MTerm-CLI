// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-lock-recovery (OpenAI / GPT-6; self-reported)
import { randomUUID } from 'node:crypto';
import { lstat, readFile, unlink } from 'node:fs/promises';
import { join } from 'node:path';

const CONFIRMATION = 'RECOVER-VERIFIED-ORPHAN';
const MIN_AGE_MS = 60_000;

export interface LockOwner {
  schemaVersion: 1;
  pid: number;
  token: string;
  createdAt: number;
}

export type LockDiagnosis = {
  status: 'absent' | 'owner_alive' | 'orphaned' | 'unknown';
  ageMs?: number;
};

export function lockOwnerRecord(): LockOwner {
  return { schemaVersion: 1, pid: process.pid, token: randomUUID(), createdAt: Date.now() };
}

function decodeOwner(content: string): LockOwner | undefined {
  try {
    const value = JSON.parse(content) as LockOwner;
    if (
      value.schemaVersion === 1 &&
      Number.isSafeInteger(value.pid) &&
      value.pid > 0 &&
      typeof value.token === 'string' &&
      /^[0-9a-f-]{36}$/.test(value.token) &&
      Number.isSafeInteger(value.createdAt) &&
      value.createdAt > 0
    )
      return value;
  } catch {
    /* malformed lock is never presumed orphaned */
  }
  return undefined;
}

function ownerStatus(pid: number): 'alive' | 'dead' | 'unknown' {
  try {
    process.kill(pid, 0);
    return 'alive';
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ESRCH') return 'dead';
    return 'unknown';
  }
}

export class PairingLockRecovery {
  private readonly path: string;
  constructor(root: string) {
    this.path = join(root, 'pairing-secret.v1.lock');
  }

  async inspect(): Promise<LockDiagnosis> {
    const data = await this.read();
    if (!data) return { status: 'absent' };
    if (!data.owner) return { status: 'unknown', ageMs: data.ageMs };
    const status = ownerStatus(data.owner.pid);
    return {
      status:
        status === 'alive'
          ? 'owner_alive'
          : status === 'dead' && data.ageMs >= MIN_AGE_MS
            ? 'orphaned'
            : 'unknown',
      ageMs: data.ageMs,
    };
  }

  /** Explicit local-owner recovery only; never run on startup or on lock contention. */
  async recover(options: { confirmation: string }): Promise<boolean> {
    if (options.confirmation !== CONFIRMATION) throw new Error('Owner confirmation required.');
    const data = await this.read();
    if (!data) return false;
    if (!data.owner || data.ageMs < MIN_AGE_MS || ownerStatus(data.owner.pid) !== 'dead')
      throw new Error('Lock owner unverified; refusing recovery.');
    const again = await this.read();
    if (
      !again ||
      !again.owner ||
      again.raw !== data.raw ||
      again.ageMs < MIN_AGE_MS ||
      ownerStatus(again.owner.pid) !== 'dead' ||
      again.ino !== data.ino ||
      again.mtimeMs !== data.mtimeMs
    )
      throw new Error('Lock changed; refusing recovery.');
    await unlink(this.path);
    return true;
  }

  private async read(): Promise<
    { raw: string; owner?: LockOwner; ageMs: number; ino: number; mtimeMs: number } | undefined
  > {
    let stat;
    try {
      stat = await lstat(this.path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
      throw error;
    }
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 1024)
      throw new Error('Unsafe pairing lock file.');
    const raw = await readFile(this.path, 'utf8');
    return {
      raw,
      owner: decodeOwner(raw),
      ageMs: Date.now() - stat.mtimeMs,
      ino: stat.ino,
      mtimeMs: stat.mtimeMs,
    };
  }
}
