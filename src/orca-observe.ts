// SPDX-License-Identifier: MIT
// Orca Observe: bounded, explicit read-only CLI adapters; no runtime startup.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { z } from 'zod';
import { cancelled, fail } from './errors.js';

const execFileAsync = promisify(execFile);
const MAX_OUTPUT = 65536;
const ALLOWED = {
  orca_health: ['status'],
  orca_workers_list: ['orchestration', 'worker-list'],
  orca_tasks_list: ['orchestration', 'task-list'],
  orca_inbox_peek: ['orchestration', 'check'],
  orca_gate_list: ['orchestration', 'gate-list'],
} as const;
export type OrcaObserveName = keyof typeof ALLOWED;
export const orcaObserveNames = Object.freeze(Object.keys(ALLOWED) as OrcaObserveName[]);
export const orcaObserveInput = z.strictObject({
  runId: z
    .string()
    .min(1)
    .max(128)
    .regex(/^[A-Za-z0-9_-]+$/)
    .optional(),
  limit: z.number().int().min(1).max(50).optional(),
});
export type OrcaObserveArgs = z.infer<typeof orcaObserveInput>;

export function orcaObserveArgv(name: OrcaObserveName, args: OrcaObserveArgs): string[] {
  const operation = ALLOWED[name];
  if (!operation) fail('ORCA_UNSUPPORTED', 'Unsupported Orca observation.');
  const validated = orcaObserveInput.parse(args);
  if (validated.limit !== undefined && name !== 'orca_workers_list')
    fail('INVALID_ARGUMENT', 'A limit is only supported for worker listing.');
  if (validated.runId && name === 'orca_health') fail('INVALID_ARGUMENT', 'Health is not scoped to a run.');
  const result: string[] = [...operation, '--json'];
  if (name === 'orca_inbox_peek') result.push('--peek');
  if (name === 'orca_tasks_list') result.push('--brief');
  if (validated.runId) result.push('--run', validated.runId);
  if (validated.limit !== undefined) result.push('--limit', String(validated.limit));
  return result;
}

export async function orcaObserve(
  name: OrcaObserveName,
  args: OrcaObserveArgs,
  signal?: AbortSignal,
  options: { executable?: string; timeoutMs?: number } = {},
): Promise<unknown> {
  cancelled(signal);
  const executable = options.executable ?? 'orca';
  const timeout = Math.min(10000, Math.max(100, options.timeoutMs ?? 5000));
  const argv = orcaObserveArgv(name, args);
  let output: string;
  try {
    const result = await execFileAsync(executable, argv, {
      windowsHide: true,
      shell: false,
      timeout,
      maxBuffer: MAX_OUTPUT,
      signal,
      env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot } as NodeJS.ProcessEnv,
    });
    output = result.stdout;
  } catch (error) {
    cancelled(signal);
    if ((error as NodeJS.ErrnoException).code === 'ABORT_ERR') fail('CANCELLED', 'Operation cancelled.');
    if ((error as NodeJS.ErrnoException).code === 'ETIMEDOUT')
      fail('ORCA_TIMEOUT', 'Orca observation timed out.');
    fail('ORCA_UNAVAILABLE', 'Orca observation could not be completed.');
  }
  if (Buffer.byteLength(output, 'utf8') > MAX_OUTPUT)
    fail('ORCA_OUTPUT_LIMIT', 'Orca output exceeded its limit.');
  let parsed: unknown;
  try {
    parsed = JSON.parse(output);
  } catch {
    fail('ORCA_RESPONSE', 'Orca did not return a JSON document.');
  }
  return parsed;
}
