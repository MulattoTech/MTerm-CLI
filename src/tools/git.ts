// SPDX-License-Identifier: MIT
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/server';
import type { GitService } from '../git.js';
import { resolveExecutable } from '../executables.js';
import { childEnvironment } from '../processes.js';
import { cancelled, fail, safeError } from '../errors.js';

const execFileAsync = promisify(execFile);
const repoPath = z.string().min(1).max(4096).default('.');
const refName = z
  .string()
  .min(1)
  .max(120)
  .regex(/^[a-zA-Z0-9_./-]+$/)
  .refine((v) => !v.startsWith('-') && !v.includes('..'), 'Invalid git reference name');

export const gitToolSchemas = {
  log: z.strictObject({
    path: repoPath,
    limit: z.number().int().min(1).max(100).default(15),
    ref: refName.optional(),
  }),
  diff: z.strictObject({ path: repoPath, staged: z.boolean().default(false), base: refName.optional() }),
  blame: z.strictObject({
    path: repoPath,
    file: z.string().min(1).max(4096),
    startLine: z.number().int().min(1).max(100000).optional(),
    endLine: z.number().int().min(1).max(100000).optional(),
  }),
  branch: z.strictObject({
    path: repoPath,
    create: refName.optional(),
    checkout: refName.optional(),
    deleteBranch: refName.optional(),
  }),
  commit: z.strictObject({
    path: repoPath,
    message: z.string().min(1).max(500),
    stageAll: z.boolean().default(false),
    allowEmpty: z.boolean().default(false),
  }),
  sync: z.strictObject({
    path: repoPath,
    direction: z.enum(['pull', 'push']),
    remote: refName.default('origin'),
    branch: refName.optional(),
    ffOnly: z.boolean().default(true),
  }),
};

async function runScopedGit(
  gitService: GitService,
  inputPath: string,
  args: string[],
  signal?: AbortSignal,
): Promise<{ repoRoot: string; stdout: string }> {
  cancelled(signal);
  const target = await gitService.policy.resolve(inputPath);
  const st = await fs.lstat(target);
  const dir = st.isDirectory() ? target : path.dirname(target);
  const gitBin = await resolveExecutable('git');
  const { stdout } = await execFileAsync(
    gitBin,
    [
      '--no-pager',
      '--no-optional-locks',
      '-c',
      'core.fsmonitor=false',
      '-c',
      'core.hooksPath=/dev/null',
      '-C',
      dir,
      ...args,
    ],
    {
      windowsHide: true,
      shell: false,
      timeout: 15000,
      maxBuffer: 262144,
      signal,
      env: {
        ...childEnvironment(),
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null',
        GIT_OPTIONAL_LOCKS: '0',
        GIT_TERMINAL_PROMPT: '0',
      },
    },
  );
  const top = (
    await execFileAsync(gitBin, ['-C', dir, 'rev-parse', '--show-toplevel'], {
      windowsHide: true,
      shell: false,
      timeout: 5000,
      maxBuffer: 4096,
      signal,
      env: childEnvironment(),
    })
  ).stdout.trim();
  const repoRoot = path.resolve(top);
  if (!gitService.policy.inside(repoRoot)) fail('GIT_OUTSIDE_ROOT', 'Repository lies outside allowed roots.');
  const gitDir = (
    await execFileAsync(gitBin, ['-C', dir, 'rev-parse', '--absolute-git-dir'], {
      windowsHide: true,
      shell: false,
      timeout: 5000,
      maxBuffer: 4096,
      signal,
      env: childEnvironment(),
    })
  ).stdout.trim();
  if (!gitService.policy.inside(path.resolve(gitDir)))
    fail('GIT_OUTSIDE_ROOT', 'Git metadata lies outside allowed roots.');
  return { repoRoot, stdout };
}

export async function gitLog(gitService: GitService, input: unknown, signal?: AbortSignal) {
  const parsed = gitToolSchemas.log.parse(input);
  const args = ['log', '-n', String(parsed.limit), '--oneline', '--decorate'];
  if (parsed.ref) args.push(parsed.ref);
  const res = await runScopedGit(gitService, parsed.path, args, signal);
  return {
    path: gitService.policy.relative(res.repoRoot),
    commits: res.stdout.trim().split(/\r?\n/).filter(Boolean),
  };
}

export async function gitBlame(gitService: GitService, input: unknown, signal?: AbortSignal) {
  const parsed = gitToolSchemas.blame.parse(input);
  const fileFull = await gitService.policy.resolve(parsed.file);
  const relFile = path.relative(path.dirname(fileFull), fileFull) ? fileFull : parsed.file;
  const args = ['blame', '--porcelain'];
  if (parsed.startLine !== undefined || parsed.endLine !== undefined) {
    const start = parsed.startLine ?? 1;
    const end = parsed.endLine ?? start;
    if (end < start) fail('INVALID_ARGUMENT', 'endLine must be greater than or equal to startLine.');
    args.push('-L', `${start},${end}`);
  }
  args.push('--', relFile);
  const res = await runScopedGit(gitService, parsed.path, args, signal);
  return { file: gitService.policy.relative(fileFull), blame: res.stdout };
}

export async function gitBranch(gitService: GitService, input: unknown, signal?: AbortSignal) {
  const parsed = gitToolSchemas.branch.parse(input);
  const actions = [parsed.create, parsed.checkout, parsed.deleteBranch].filter(Boolean);
  if (actions.length > 1) fail('INVALID_ARGUMENT', 'Specify at most one branch mutation per call.');
  if (parsed.create) {
    const res = await runScopedGit(gitService, parsed.path, ['branch', parsed.create], signal);
    return { action: 'create', branch: parsed.create, stdout: res.stdout.trim() };
  }
  if (parsed.checkout) {
    const res = await runScopedGit(gitService, parsed.path, ['checkout', parsed.checkout], signal);
    return { action: 'checkout', branch: parsed.checkout, stdout: res.stdout.trim() };
  }
  if (parsed.deleteBranch) {
    const res = await runScopedGit(gitService, parsed.path, ['branch', '-d', parsed.deleteBranch], signal);
    return { action: 'delete', branch: parsed.deleteBranch, stdout: res.stdout.trim() };
  }
  const res = await runScopedGit(
    gitService,
    parsed.path,
    ['branch', '-a', '--format=%(refname:short)'],
    signal,
  );
  return { action: 'list', branches: res.stdout.trim().split(/\r?\n/).filter(Boolean) };
}

export async function gitCommit(
  gitService: GitService,
  input: unknown,
  signal?: AbortSignal,
  allowWrite = true,
) {
  if (!allowWrite || !gitService.policy.inside(gitService.policy.root))
    fail('WRITE_DISABLED', 'Git mutation disabled.');
  const parsed = gitToolSchemas.commit.parse(input);
  if (parsed.stageAll) await runScopedGit(gitService, parsed.path, ['add', '-A'], signal);
  const args = ['commit', '-m', parsed.message];
  if (parsed.allowEmpty) args.push('--allow-empty');
  const res = await runScopedGit(gitService, parsed.path, args, signal);
  return { committed: true, stdout: res.stdout.trim() };
}

export async function gitSync(
  gitService: GitService,
  input: unknown,
  signal?: AbortSignal,
  allowWrite = true,
) {
  if (!allowWrite) fail('WRITE_DISABLED', 'Git remote sync requires --allow-write.');
  const parsed = gitToolSchemas.sync.parse(input);
  const args =
    parsed.direction === 'pull'
      ? [
          'pull',
          ...(parsed.ffOnly ? ['--ff-only'] : []),
          parsed.remote,
          ...(parsed.branch ? [parsed.branch] : []),
        ]
      : ['push', parsed.remote, ...(parsed.branch ? [parsed.branch] : [])];
  const res = await runScopedGit(gitService, parsed.path, args, signal);
  return { direction: parsed.direction, remote: parsed.remote, stdout: res.stdout.trim() };
}

function formatResult(payload: unknown, isError = false) {
  const text = JSON.stringify(payload);
  return {
    content: [{ type: 'text' as const, text }],
    structuredContent: payload as Record<string, unknown>,
    isError,
  };
}

export function registerGitTools(server: McpServer, gitService: GitService, allowWrite: boolean): void {
  const wrap =
    (handler: (args: unknown, signal: AbortSignal) => Promise<unknown>) =>
    async (args: unknown, ctx: { mcpReq?: { signal?: AbortSignal } }) => {
      try {
        return formatResult(await handler(args, ctx?.mcpReq?.signal as AbortSignal), false);
      } catch (err) {
        return formatResult({ ok: false, error: safeError(err) }, true);
      }
    };

  server.registerTool(
    'mterm_git_log',
    {
      description: 'Inspect bounded commit history for a repository within trusted roots.',
      inputSchema: gitToolSchemas.log,
      annotations: { readOnlyHint: true },
    },
    wrap((a, s) => gitLog(gitService, a, s)),
  );
  server.registerTool(
    'mterm_git_blame',
    {
      description: 'Inspect line-level git blame for a file within trusted roots.',
      inputSchema: gitToolSchemas.blame,
      annotations: { readOnlyHint: true },
    },
    wrap((a, s) => gitBlame(gitService, a, s)),
  );
  server.registerTool(
    'mterm_git_branch',
    {
      description: 'List, create, switch, or delete local git branches within trusted roots.',
      inputSchema: gitToolSchemas.branch,
      annotations: { readOnlyHint: false },
    },
    wrap((a, s) => gitBranch(gitService, a, s)),
  );
  if (allowWrite) {
    server.registerTool(
      'mterm_git_commit',
      {
        description: 'Commit staged (or all tracked/untracked when stageAll=true) changes with a message.',
        inputSchema: gitToolSchemas.commit,
        annotations: { readOnlyHint: false, destructiveHint: true },
      },
      wrap((a, s) => gitCommit(gitService, a, s, allowWrite)),
    );
    server.registerTool(
      'mterm_git_sync',
      {
        description: 'Pull or push changes with a configured remote inside trusted roots.',
        inputSchema: gitToolSchemas.sync,
        annotations: { readOnlyHint: false, destructiveHint: true },
      },
      wrap((a, s) => gitSync(gitService, a, s, allowWrite)),
    );
  }
}
