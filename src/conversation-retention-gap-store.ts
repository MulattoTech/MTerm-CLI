// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-gap-store (OpenAI / GPT-6; self-reported)
import { createHash } from 'node:crypto';
import { mkdir, lstat, open } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { withJournalLock } from './conversation-retention-store.js';
import type { CoverageGap } from './conversation-retention-tab-lifecycle.js';

const MAX_BYTES = 2 * 1024 * 1024;
const MAX_EVENTS = 10_000;
const REASONS = new Set([
  'navigation',
  'identity_unavailable',
  'not_visible',
  'tab_closed',
  'invalid_snapshot',
]);

export type GapRecord = CoverageGap & {
  schemaVersion: 2;
  sequence: number;
  previousDigest: string;
  digest: string;
};

function validate(gap: CoverageGap): void {
  if (
    !gap ||
    typeof gap !== 'object' ||
    Object.keys(gap).sort().join(',') !== 'conversationId,eventId,observedAt,reason,tabId' ||
    typeof gap.eventId !== 'string' ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(gap.eventId) ||
    typeof gap.tabId !== 'string' ||
    !/^[A-Za-z0-9_-]{1,64}$/.test(gap.tabId) ||
    !(
      gap.conversationId === null ||
      (typeof gap.conversationId === 'string' &&
        /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(gap.conversationId))
    ) ||
    !REASONS.has(gap.reason) ||
    typeof gap.observedAt !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(gap.observedAt) ||
    !Number.isFinite(Date.parse(gap.observedAt)) ||
    new Date(gap.observedAt).toISOString() !== gap.observedAt
  )
    throw new TypeError('Invalid sanitized coverage gap.');
}

function digest(gap: CoverageGap, sequence: number, previousDigest: string): string {
  return createHash('sha256')
    .update(
      JSON.stringify([
        2,
        gap.eventId,
        sequence,
        previousDigest,
        gap.tabId,
        gap.conversationId,
        gap.reason,
        gap.observedAt,
      ]),
    )
    .digest('hex');
}

async function notLink(path: string): Promise<void> {
  try {
    const stat = await lstat(path);
    if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error('Unsafe gap directory.');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}

export class LocalCoverageGapJournal {
  private readonly directory: string;
  private readonly path: string;
  constructor(root: string) {
    if (typeof root !== 'string' || !root.trim()) throw new TypeError('Local root required.');
    this.directory = join(resolve(root), 'coverage-gaps');
    this.path = join(this.directory, 'gaps.v2.jsonl');
  }

  async replay(): Promise<{ records: GapRecord[]; repairedTail: boolean }> {
    await this.prepare();
    return withJournalLock(this.directory, () => this.replayUnlocked());
  }

  async append(gap: CoverageGap): Promise<GapRecord> {
    validate(gap);
    await this.prepare();
    return withJournalLock(this.directory, async () => {
      const replay = await this.replayUnlocked();
      const existing = replay.records.find((record) => record.eventId === gap.eventId);
      if (existing) {
        if (
          existing.tabId !== gap.tabId ||
          existing.conversationId !== gap.conversationId ||
          existing.reason !== gap.reason ||
          existing.observedAt !== gap.observedAt
        )
          throw new Error('Conflicting coverage event identity.');
        return existing;
      }
      if (replay.records.length >= MAX_EVENTS) throw new Error('Gap journal event limit reached.');
      const sequence = replay.records.length + 1;
      const previousDigest = replay.records.at(-1)?.digest ?? '0'.repeat(64);
      const event: GapRecord = {
        ...gap,
        schemaVersion: 2,
        sequence,
        previousDigest,
        digest: digest(gap, sequence, previousDigest),
      };
      const frame = JSON.stringify(event) + '\n';
      const file = await open(this.path, 'a', 0o600);
      try {
        const stat = await file.stat();
        if (!stat.isFile() || stat.size + Buffer.byteLength(frame) > MAX_BYTES)
          throw new Error('Gap journal byte limit reached.');
        await file.writeFile(frame);
        await file.sync();
      } finally {
        await file.close();
      }
      return event;
    });
  }

  private async prepare(): Promise<void> {
    const base = resolve(this.directory, '..');
    await notLink(base);
    await mkdir(base, { recursive: true });
    await notLink(this.directory);
    await mkdir(this.directory, { recursive: true });
    const stat = await lstat(this.path).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return undefined;
      throw error;
    });
    if (stat && (!stat.isFile() || stat.isSymbolicLink())) throw new Error('Unsafe gap file.');
  }

  private async replayUnlocked(): Promise<{ records: GapRecord[]; repairedTail: boolean }> {
    let file;
    try {
      file = await open(this.path, 'r+');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { records: [], repairedTail: false };
      throw error;
    }
    try {
      const stat = await file.stat();
      if (!stat.isFile() || stat.size > MAX_BYTES) throw new Error('Invalid or oversized gap journal.');
      const bytes = Buffer.alloc(stat.size);
      let offset = 0;
      while (offset < bytes.length) {
        const read = await file.read(bytes, offset, bytes.length - offset, offset);
        if (!read.bytesRead) throw new Error('Unexpected gap journal EOF.');
        offset += read.bytesRead;
      }
      const end = bytes.lastIndexOf(10) + 1;
      const complete = bytes.subarray(0, end);
      const repairedTail = end !== bytes.length;
      const records: GapRecord[] = [];
      for (const line of complete.toString('utf8').split('\n').filter(Boolean)) {
        if (records.length >= MAX_EVENTS) throw new Error('Gap journal event limit exceeded.');
        let claimed: GapRecord;
        try {
          claimed = JSON.parse(line) as GapRecord;
        } catch {
          throw new Error('Corrupt complete gap frame.');
        }
        const raw: CoverageGap = {
          eventId: claimed.eventId,
          tabId: claimed.tabId,
          conversationId: claimed.conversationId,
          reason: claimed.reason,
          observedAt: claimed.observedAt,
        };
        validate(raw);
        const sequence = records.length + 1;
        const previousDigest = records.at(-1)?.digest ?? '0'.repeat(64);
        if (records.some((record) => record.eventId === raw.eventId))
          throw new Error('Duplicate durable gap identity.');
        const expected: GapRecord = {
          ...raw,
          schemaVersion: 2,
          sequence,
          previousDigest,
          digest: digest(raw, sequence, previousDigest),
        };
        if (JSON.stringify(claimed) !== JSON.stringify(expected))
          throw new Error('Gap journal integrity mismatch.');
        records.push(expected);
      }
      if (repairedTail) {
        await file.truncate(end);
        await file.sync();
      }
      return { records, repairedTail };
    } finally {
      await file.close();
    }
  }
}
