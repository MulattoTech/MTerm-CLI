// SPDX-License-Identifier: MIT
// AI-Change: 2026-11-16-chat-continuity-authority (OpenAI / GPT-6; self-reported)
import { randomUUID } from 'node:crypto';
import { lstat, mkdir, open, readFile, rename, unlink } from 'node:fs/promises';
import { dirname, join, parse, resolve } from 'node:path';
import { withJournalLock } from './conversation-retention-store.js';

export type GapAuthorityState = Readonly<{
  schemaVersion: 1;
  epoch: string;
  enabled: boolean;
  excluded: string[];
}>;

const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const validId = (id: string) => typeof id === 'string' && ID.test(id);

function validate(state: unknown): asserts state is GapAuthorityState {
  if (!state || typeof state !== 'object') throw new Error('Invalid durable gap authority.');
  const raw = state as Record<string, unknown>;
  if (
    Object.keys(raw).sort().join(',') !== 'enabled,epoch,excluded,schemaVersion' ||
    raw.schemaVersion !== 1 ||
    typeof raw.enabled !== 'boolean' ||
    typeof raw.epoch !== 'string' ||
    !UUID.test(raw.epoch) ||
    !Array.isArray(raw.excluded) ||
    raw.excluded.length > 10000 ||
    raw.excluded.some((id) => !validId(id)) ||
    new Set(raw.excluded).size !== raw.excluded.length ||
    [...raw.excluded].sort().join('\0') !== raw.excluded.join('\0')
  )
    throw new Error('Invalid durable gap authority.');
}

async function rejectLinks(path: string, directory: boolean): Promise<void> {
  const stat = await lstat(path).catch((e: NodeJS.ErrnoException) => {
    if (e.code === 'ENOENT') return undefined;
    throw e;
  });
  if (
    stat &&
    (stat.isSymbolicLink() || (directory ? !stat.isDirectory() : !stat.isFile() || stat.nlink !== 1))
  )
    throw new Error('Unsafe durable gap authority path.');
}

async function rejectLinkedAncestors(path: string): Promise<void> {
  const target = resolve(path);
  const root = parse(target).root;
  for (let current = target; ; current = dirname(current)) {
    await rejectLinks(current, true);
    if (current === root) break;
  }
}

/**
 * Fail-closed durable owner gate for synthetic gap persistence. All callers must
 * hold the SAME authority root lock across both checking and appending.
 * There is no implicit grant; missing/corrupt state refuses writes.
 */
export class DurableGapAuthority {
  private readonly dir: string;
  private readonly path: string;

  constructor(root: string) {
    if (typeof root !== 'string' || !root.trim()) throw new TypeError('Authority root required.');
    this.dir = join(resolve(root), 'coverage-authority');
    this.path = join(this.dir, 'consent.v1.json');
  }

  private async prepare(): Promise<void> {
    const base = resolve(this.dir, '..');
    await rejectLinkedAncestors(base);
    await mkdir(base, { recursive: true });
    await rejectLinkedAncestors(base);
    await rejectLinks(this.dir, true);
    await mkdir(this.dir, { recursive: true });
    await rejectLinks(this.path, false);
  }

  private async read(): Promise<GapAuthorityState | null> {
    const bytes = await readFile(this.path).catch((e: NodeJS.ErrnoException) => {
      if (e.code === 'ENOENT') return null;
      throw e;
    });
    if (bytes === null) return null;
    if (bytes.byteLength > 131072) throw new Error('Oversized durable gap authority.');
    let state: unknown;
    try {
      state = JSON.parse(bytes.toString('utf8'));
    } catch {
      throw new Error('Invalid durable gap authority.');
    }
    validate(state);
    return state;
  }

  private async persist(state: GapAuthorityState): Promise<void> {
    validate(state);
    const temp = join(this.dir, 'consent-' + randomUUID() + '.tmp');
    const handle = await open(temp, 'wx', 0o600);
    try {
      await handle.writeFile(JSON.stringify(state) + '\n', 'utf8');
      await handle.sync();
    } finally {
      await handle.close();
    }
    try {
      await rename(temp, this.path);
    } catch (error) {
      await unlink(temp).catch(() => {});
      throw error;
    }
  }

  async snapshot(): Promise<GapAuthorityState | null> {
    await this.prepare();
    return withJournalLock(this.dir, () => this.read());
  }

  /** Requires an explicit owner-invoked grant, never called during initialization. */
  async grant(): Promise<string> {
    await this.prepare();
    return withJournalLock(this.dir, async () => {
      const old = await this.read();
      const state: GapAuthorityState = {
        schemaVersion: 1,
        epoch: randomUUID(),
        enabled: true,
        excluded: old?.excluded ?? [],
      };
      await this.persist(state);
      return state.epoch;
    });
  }

  async revoke(): Promise<void> {
    await this.prepare();
    await withJournalLock(this.dir, async () => {
      const old = await this.read();
      await this.persist({
        schemaVersion: 1,
        epoch: randomUUID(),
        enabled: false,
        excluded: old?.excluded ?? [],
      });
    });
  }

  async exclude(conversationId: string): Promise<void> {
    if (!validId(conversationId)) throw new TypeError('Invalid conversation identity.');
    await this.prepare();
    await withJournalLock(this.dir, async () => {
      const old = await this.read();
      await this.persist({
        schemaVersion: 1,
        epoch: randomUUID(),
        enabled: old?.enabled ?? false,
        excluded: [...new Set([...(old?.excluded ?? []), conversationId])].sort(),
      });
    });
  }

  /** callback must include the full durable append; stale epoch never executes. */
  async withAuthorizedWrite<T>(
    epoch: string,
    conversationId: string | null,
    append: () => Promise<T>,
  ): Promise<T> {
    if (
      typeof epoch !== 'string' ||
      !UUID.test(epoch) ||
      (conversationId !== null && !validId(conversationId))
    )
      throw new TypeError('Invalid authority argument.');
    await this.prepare();
    return withJournalLock(this.dir, async () => {
      const state = await this.read();
      if (
        !state?.enabled ||
        state.epoch !== epoch ||
        (conversationId !== null && state.excluded.includes(conversationId))
      )
        throw new Error('Durable gap authority denied.');
      return append();
    });
  }
}
