// SPDX-License-Identifier: MIT
import fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/server';
import { FileService, fileSchemas } from '../files.js';
import { ignored, privateName } from '../policy.js';
import { cancelled, fail, safeError } from '../errors.js';

export const filesystemToolSchemas = {
  read: fileSchemas.read,
  write: fileSchemas.write,
  edit: z.strictObject({
    path: z.string().min(1).max(4096),
    oldText: z.string().min(1).max(262144),
    newText: z.string().max(262144),
    expectedVersion: z.union([z.literal('missing'), z.string().regex(/^[a-f0-9]{64}$/)]).optional(),
    expectedReplacements: z.number().int().min(1).max(1000).default(1),
  }),
  glob: z.strictObject({
    path: z.string().min(1).max(4096).default('.'),
    pattern: z.string().min(1).max(256),
    maxResults: z.number().int().min(1).max(500).default(100),
    maxDepth: z.number().int().min(0).max(16).default(8),
  }),
  search: fileSchemas.search.omit({ mode: true }),
  info: fileSchemas.info,
};

function escapeRegExp(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function globMatch(relPath: string, entryName: string, pattern: string): boolean {
  const normalizedRel = relPath.replace(/\\/g, '/');
  const escaped = pattern
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*/g, '.*')
    .replace(/\*/g, '[^/]*')
    .replace(/\?/g, '[^/]');
  const rx = new RegExp(`^${escaped}$`, 'i');
  return rx.test(normalizedRel) || rx.test(entryName);
}

async function collectGlobMatches(
  files: FileService,
  dirPath: string,
  pattern: string,
  depth: number,
  maxDepth: number,
  maxResults: number,
  out: Array<{ path: string; directory: boolean; file: boolean }>,
  signal?: AbortSignal,
): Promise<boolean> {
  cancelled(signal);
  if (out.length >= maxResults) return true;
  const dir = await fs.opendir(dirPath);
  for await (const entry of dir) {
    cancelled(signal);
    if (out.length >= maxResults) return true;
    if (entry.isSymbolicLink() || privateName(entry.name) || ignored.has(entry.name.toLowerCase())) continue;
    const candidate = path.join(dirPath, entry.name);
    let resolved: string;
    try {
      resolved = await files.policy.resolve(files.policy.relative(candidate));
    } catch {
      continue;
    }
    const rel = files.policy.relative(resolved);
    if (globMatch(rel, entry.name, pattern)) {
      out.push({ path: rel, directory: entry.isDirectory(), file: entry.isFile() });
      if (out.length >= maxResults) return true;
    }
    if (entry.isDirectory() && depth < maxDepth) {
      const hitLimit = await collectGlobMatches(
        files,
        resolved,
        pattern,
        depth + 1,
        maxDepth,
        maxResults,
        out,
        signal,
      );
      if (hitLimit) return true;
    }
  }
  return false;
}

export async function editTextFile(
  files: FileService,
  input: unknown,
  signal?: AbortSignal,
): Promise<{ path: string; replacements: number; version: string }> {
  cancelled(signal);
  if (!files.allowWrite) fail('WRITE_DISABLED', 'File mutation requires --allow-write.');
  const parsed = filesystemToolSchemas.edit.parse(input);
  const current = await files.read({ path: parsed.path });
  cancelled(signal);
  const matches = current.text.match(new RegExp(escapeRegExp(parsed.oldText), 'g'))?.length ?? 0;
  if (matches !== parsed.expectedReplacements) {
    fail('EDIT_MISMATCH', `Expected ${parsed.expectedReplacements} occurrence(s), found ${matches}.`);
  }
  const nextText = current.text.split(parsed.oldText).join(parsed.newText);
  const expectedVersion = parsed.expectedVersion ?? current.version;
  const saved = await files.write({ path: current.path, text: nextText, expectedVersion }, signal);
  return { path: saved.path, replacements: matches, version: saved.version };
}

export async function globFiles(
  files: FileService,
  input: unknown,
  signal?: AbortSignal,
): Promise<{
  root: string;
  matches: Array<{ path: string; directory: boolean; file: boolean }>;
  truncated: boolean;
}> {
  cancelled(signal);
  const parsed = filesystemToolSchemas.glob.parse(input);
  const root = await files.policy.resolve(parsed.path);
  const matches: Array<{ path: string; directory: boolean; file: boolean }> = [];
  const truncated = await collectGlobMatches(
    files,
    root,
    parsed.pattern,
    0,
    parsed.maxDepth,
    parsed.maxResults,
    matches,
    signal,
  );
  return { root: files.policy.relative(root), matches, truncated };
}

function formatToolResult(payload: unknown, isError = false) {
  const text = JSON.stringify(payload);
  return {
    content: [{ type: 'text' as const, text }],
    structuredContent: payload as Record<string, unknown>,
    isError,
  };
}

export function registerFilesystemTools(server: McpServer, files: FileService): void {
  const wrap =
    (handler: (args: unknown, signal: AbortSignal) => Promise<unknown>) =>
    async (args: unknown, ctx: { mcpReq?: { signal?: AbortSignal } }) => {
      try {
        const result = await handler(args, ctx?.mcpReq?.signal as AbortSignal);
        return formatToolResult(result, false);
      } catch (err) {
        return formatToolResult({ ok: false, error: safeError(err) }, true);
      }
    };

  server.registerTool(
    'mterm_fs_read',
    {
      description: 'Read bounded UTF-8 file text and SHA-256 version within trusted roots.',
      inputSchema: filesystemToolSchemas.read,
      annotations: { readOnlyHint: true, destructiveHint: false },
    },
    wrap((a) => files.read(a)),
  );
  server.registerTool(
    'mterm_fs_info',
    {
      description: 'Inspect bounded file or directory metadata within trusted roots.',
      inputSchema: filesystemToolSchemas.info,
      annotations: { readOnlyHint: true, destructiveHint: false },
    },
    wrap((a) => files.info(a)),
  );
  server.registerTool(
    'mterm_fs_glob',
    {
      description: 'Match files and directories by glob pattern within trusted roots.',
      inputSchema: filesystemToolSchemas.glob,
      annotations: { readOnlyHint: true, destructiveHint: false },
    },
    wrap((a, s) => globFiles(files, a, s)),
  );
  server.registerTool(
    'mterm_fs_search',
    {
      description: 'Search file contents within trusted roots with bounded results and timeout.',
      inputSchema: filesystemToolSchemas.search,
      annotations: { readOnlyHint: true, destructiveHint: false },
    },
    wrap((a, s) => files.search({ ...(a as object), mode: 'content' }, s)),
  );
  if (files.allowWrite) {
    server.registerTool(
      'mterm_fs_write',
      {
        description: 'Write or atomically update UTF-8 file text with optimistic version checking.',
        inputSchema: filesystemToolSchemas.write,
        annotations: { readOnlyHint: false, destructiveHint: true },
      },
      wrap((a, s) => files.write(a, s)),
    );
    server.registerTool(
      'mterm_fs_edit',
      {
        description: 'Replace exact text occurrences in a scoped file with version and count guards.',
        inputSchema: filesystemToolSchemas.edit,
        annotations: { readOnlyHint: false, destructiveHint: true },
      },
      wrap((a, s) => editTextFile(files, a, s)),
    );
  }
}
