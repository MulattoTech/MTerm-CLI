// SPDX-License-Identifier: MIT
// Opt-in MCP instance metrics. Never record tool arguments, file contents,
// model prompts, errors' free-form messages, credentials or token estimates.
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

const NAME = /^mterm-instance-[0-9a-f-]{36}\.json$/;
export const CATEGORIES = [
  'read',
  'write',
  'process',
  'git',
  'configuration',
  'extensions',
  'other',
] as const;
type Category = (typeof CATEGORIES)[number];
type Activity = { at: string; tool: string; category: Category; outcome: string; durationMs: number };
type Instance = {
  schemaVersion: 1;
  id: string;
  label: string;
  labelSource: 'operator';
  clientReportedName: string | null;
  pid: number;
  startedAt: string;
  heartbeatAt: string;
  stoppedAt: string | null;
  activeRequests: number;
  ownedRunningJobs: number;
  totalCalls: number;
  failedCalls: number;
  categories: Record<Category, number>;
  recent: Activity[];
};
const counts = () => Object.fromEntries(CATEGORIES.map((k) => [k, 0])) as Record<Category, number>;
const now = () => new Date().toISOString();
const clamp = (value: number) => Math.max(0, Math.min(600000, Math.round(value)));
const isSafeLabel = (s: string) => s.length > 0 && s.length <= 56 && /^[a-zA-Z0-9 _.-]+$/.test(s);

export function classifyTool(tool: string): Category {
  if (tool.startsWith('mterm_pack_')) return 'extensions';
  if (
    /^mterm_(start_process|stop_process|process|list_sessions|read_process_output|start_isolated|stop_isolated|isolation)/.test(
      tool,
    )
  )
    return 'process';
  if (/^mterm_(write|edit|move|create|remove_file)/.test(tool)) return 'write';
  if (/^mterm_(read|list|get_file|search|audit|system_info|capabilit)/.test(tool)) return 'read';
  if (tool.startsWith('mterm_git_')) return 'git';
  if (/^mterm_(config|set_config|compat_config)/.test(tool)) return 'configuration';
  return 'other';
}
export async function checkFleetDirectory(directory: string): Promise<string> {
  if (!path.isAbsolute(directory)) throw Error('Fleet state directory must be an absolute path.');
  const resolved = path.resolve(directory);
  if (path.parse(resolved).root === resolved)
    throw Error('Fleet state directory cannot be a filesystem root.');
  await fs.mkdir(resolved, { recursive: true, mode: 0o700 });
  const stat = await fs.lstat(resolved);
  if (!stat.isDirectory() || stat.isSymbolicLink())
    throw Error('Fleet state directory must be a real directory.');
  return resolved;
}
export class FleetTelemetry {
  readonly id = randomUUID();
  private state: Instance;
  private directory: string;
  private pending: Promise<void> = Promise.resolve();
  private timer?: NodeJS.Timeout;
  private closed = false;
  private failures = 0;
  private ownedJobs: (() => number) | undefined;
  private constructor(directory: string, label: string) {
    this.directory = directory;
    const time = now();
    this.state = {
      schemaVersion: 1,
      id: this.id,
      label,
      labelSource: 'operator',
      clientReportedName: null,
      pid: process.pid,
      startedAt: time,
      heartbeatAt: time,
      stoppedAt: null,
      activeRequests: 0,
      ownedRunningJobs: 0,
      totalCalls: 0,
      failedCalls: 0,
      categories: counts(),
      recent: [],
    };
  }
  static async open(directory: string, label = 'Unlabeled MCP client'): Promise<FleetTelemetry> {
    if (!isSafeLabel(label)) throw Error('Fleet label must be 1-56 safe visible characters.');
    const recorder = new FleetTelemetry(await checkFleetDirectory(directory), label);
    await recorder.flush();
    recorder.timer = setInterval(() => {
      if (!recorder.closed)
        void recorder.flush().catch(() => {
          recorder.failures++;
        });
    }, 3000);
    recorder.timer.unref();
    return recorder;
  }
  setClientReportedName(value: string | undefined): void {
    if (this.closed || typeof value !== 'string') return;
    if (!isSafeLabel(value)) return;
    if (this.state.clientReportedName !== value) {
      this.state.clientReportedName = value;
      void this.flush().catch(() => {
        this.failures++;
      });
    }
  }
  setOwnedJobs(provider: () => number): void {
    if (this.closed) throw Error('Fleet recorder closed.');
    this.ownedJobs = provider;
  }
  private save(): Promise<void> {
    if (this.ownedJobs) {
      try {
        const value = this.ownedJobs();
        this.state.ownedRunningJobs = Number.isSafeInteger(value) && value >= 0 && value <= 32 ? value : 0;
      } catch {
        this.state.ownedRunningJobs = 0;
      }
    }
    const snapshot = JSON.stringify({ ...this.state, heartbeatAt: now() }) + '\n';
    const destination = path.join(this.directory, 'mterm-instance-' + this.id + '.json');
    const temp = path.join(this.directory, '.' + this.id + '-' + randomUUID() + '.tmp');
    const task = async () => {
      await fs.writeFile(temp, snapshot, { flag: 'wx', mode: 0o600 });
      try {
        await fs.rename(temp, destination);
      } finally {
        await fs.rm(temp, { force: true }).catch(() => {});
      }
    };
    this.pending = this.pending.catch(() => {}).then(task);
    return this.pending;
  }
  async flush(): Promise<void> {
    await this.save();
  }
  begin(tool: string): (outcome: string, durationMs: number) => Promise<void> {
    if (this.closed) throw Error('Fleet recorder closed.');
    this.state.activeRequests++;
    void this.flush().catch(() => {
      this.failures++;
    });
    let done = false;
    return async (outcome: string, durationMs: number) => {
      if (done) return;
      done = true;
      this.state.activeRequests = Math.max(0, this.state.activeRequests - 1);
      this.state.totalCalls++;
      const success = outcome === 'ok';
      if (!success) this.state.failedCalls++;
      const category = classifyTool(tool);
      this.state.categories[category]++;
      const cleanedTool = /^[a-z][a-z0-9_-]{0,80}$/.test(tool) ? tool : 'unknown_tool';
      const cleanedOutcome = /^[A-Z0-9_]{1,48}$/.test(outcome) ? outcome : success ? 'ok' : 'error';
      this.state.recent.push({
        at: now(),
        tool: cleanedTool,
        category,
        outcome: cleanedOutcome,
        durationMs: clamp(durationMs),
      });
      if (this.state.recent.length > 64) this.state.recent.splice(0, this.state.recent.length - 64);
      await this.flush();
    };
  }
  async record(tool: string, outcome: string, durationMs: number): Promise<void> {
    const done = this.begin(tool);
    await done(outcome, durationMs);
  }
  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    if (this.timer) clearInterval(this.timer);
    this.state.stoppedAt = now();
    this.state.activeRequests = 0;
    this.state.ownedRunningJobs = 0;
    this.ownedJobs = undefined;
    await this.flush();
  }
}
function verified(o: unknown): Instance | null {
  if (!o || typeof o !== 'object') return null;
  const v = o as Partial<Instance>;
  if (
    v.schemaVersion !== 1 ||
    typeof v.id !== 'string' ||
    !/^[0-9a-f-]{36}$/.test(v.id) ||
    typeof v.label !== 'string' ||
    !isSafeLabel(v.label) ||
    v.labelSource !== 'operator' ||
    (v.clientReportedName !== null &&
      (typeof v.clientReportedName !== 'string' || !isSafeLabel(v.clientReportedName))) ||
    typeof v.startedAt !== 'string' ||
    typeof v.heartbeatAt !== 'string' ||
    typeof v.totalCalls !== 'number' ||
    !Number.isSafeInteger(v.totalCalls) ||
    v.totalCalls < 0 ||
    typeof v.failedCalls !== 'number' ||
    !Number.isSafeInteger(v.failedCalls) ||
    v.failedCalls < 0 ||
    v.failedCalls > v.totalCalls ||
    !Number.isSafeInteger(v.activeRequests) ||
    (v.activeRequests ?? -1) < 0 ||
    !Number.isSafeInteger(v.ownedRunningJobs) ||
    (v.ownedRunningJobs ?? -1) < 0 ||
    (v.ownedRunningJobs ?? 33) > 32 ||
    !v.categories ||
    typeof v.categories !== 'object' ||
    !Array.isArray(v.recent) ||
    v.recent.length > 64
  )
    return null;
  if (
    CATEGORIES.some(
      (category) => !Number.isSafeInteger(v.categories?.[category]) || (v.categories?.[category] ?? -1) < 0,
    )
  )
    return null;
  if (CATEGORIES.reduce((n, k) => n + (v.categories?.[k] ?? 0), 0) !== v.totalCalls) return null;
  return v as Instance;
}
export async function readFleetSnapshot(directory: string) {
  const folder = await checkFleetDirectory(directory);
  const entries = (await fs.readdir(folder))
    .filter((name) => NAME.test(name))
    .sort()
    .slice(0, 256);
  const instances: Array<
    Instance & { status: 'active' | 'stale' | 'stopped'; percentages: Record<Category, number> }
  > = [];
  for (const name of entries) {
    const file = path.join(folder, name);
    try {
      const stat = await fs.lstat(file);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 65536) continue;
      const data = verified(JSON.parse(await fs.readFile(file, 'utf8')));
      if (!data || name !== 'mterm-instance-' + data.id + '.json') continue;
      const last = Date.parse(data.heartbeatAt);
      const active =
        data.stoppedAt === null &&
        Number.isFinite(last) &&
        last <= Date.now() + 5000 &&
        Date.now() - last <= 15000;
      const percentages = Object.fromEntries(
        CATEGORIES.map((k) => [
          k,
          data.totalCalls ? Number(((data.categories[k] * 100) / data.totalCalls).toFixed(1)) : 0,
        ]),
      ) as Record<Category, number>;
      instances.push({
        ...data,
        percentages,
        status: data.stoppedAt ? 'stopped' : active ? 'active' : 'stale',
      });
    } catch {
      /* Broken/truncated/skewed files are not live evidence. */
    }
  }
  instances.sort((a, b) => b.heartbeatAt.localeCompare(a.heartbeatAt));
  const categories = counts();
  let totalCalls = 0,
    failedCalls = 0,
    activeRequests = 0,
    activeInstances = 0,
    activeOwnedJobs = 0;
  for (const instance of instances) {
    totalCalls += instance.totalCalls;
    failedCalls += instance.failedCalls;
    if (instance.status === 'active') {
      activeInstances++;
      activeRequests += instance.activeRequests;
      activeOwnedJobs += instance.ownedRunningJobs;
    }
    for (const category of CATEGORIES) categories[category] += instance.categories[category];
  }
  const percentages = Object.fromEntries(
    CATEGORIES.map((k) => [k, totalCalls ? Number(((categories[k] * 100) / totalCalls).toFixed(1)) : 0]),
  ) as Record<Category, number>;
  return {
    schemaVersion: 1,
    observedAt: now(),
    totalInstances: instances.length,
    activeInstances,
    activeRequests,
    activeOwnedJobs,
    totalCalls,
    failedCalls,
    categories,
    percentages,
    instances,
    observedTokenUsage: null,
    tokenUsageSource: 'not-measured',
    clientIdentityVerified: false,
    truncated: entries.length === 256,
    note: 'Only opt-in MTerm MCP instances are counted. Active means heartbeat observed within 15 seconds; activeOwnedJobs counts only locally owned process sessions; it does not count external agent tasks.',
  };
}
